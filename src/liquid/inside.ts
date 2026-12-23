import * as THREE from "three";
import { CORES, coreField } from "../geometry/core";
import type { Loose } from "./loose";
import type { Pocket, Pose } from "./pocket";
import { aboveSurface, type Surface } from "./air";

/** Edge of the cells, and how far the kernel of a small particle reaches. `Loose.spread` takes less than two cells, so large ones get larger cells. */
const CELL = 0.08, WIDE = 0.12, WIDEST = 1.95, LARGEST = 2;
/** The integral of (1 - r²)³ over a ball of radius 1. */
const KERNEL = 0.6383;
/** Less of the kernel than this inside the pocket tells nothing about the liquid there. */
const LEAST = 0.35;
/** Cells around the pocket. The outermost are only ever read together with one inside. */
const MARGIN = 1.5;

/** What the shaders need of it. */
export interface Grid extends Pick<Inside, "from" | "size" | "share"> {
  readonly cell: number;
}

/**
 * Which part of an open pocket is full of particles, on a grid in the space of the piece at rest. The shaders show it
 * from this, because a mesh inside jelly would hide the jelly behind it.
 */
export class Inside {
  readonly cell: number;
  /** The place of the first corner of the grid, and how many it has along x, y and z. */
  readonly from: THREE.Vector3;
  readonly size: readonly [number, number, number];
  /** How much of the room at each corner is liquid: 0 to 1, with the surface at 0.5. */
  readonly share: Float32Array;
  /** The share when the particles were last there. */
  private readonly before: Float32Array;
  /** 1 over how much of the kernel there lies in the pocket, or 0 where that is too little. */
  private readonly room: Float32Array;
  /** For each corner outside the pocket: its number, how many follow, and those of the corners next to it. */
  private readonly borders: readonly number[];
  private readonly wide: number;
  /** Turns a volume in the world into one of the mould. */
  private readonly much: number;
  /** Grows with every change. */
  version = 0;

  /** `scale` is that of the particles, see `Loose`. */
  constructor(pocket: Pocket, scale: number) {
    const large = scale / pocket.size, cell = (this.cell = CELL * Math.min(LARGEST, Math.max(1, (large * WIDE) / (WIDEST * CELL))));
    const wide = (this.wide = Math.min(large * WIDE, WIDEST * cell));
    this.much = pocket.size ** -3;
    const box = new THREE.Box3().setFromArray(pocket.points as unknown as number[]);
    this.from = box.min.clone().subScalar(MARGIN * cell);
    const count = (k: 0 | 1 | 2) => Math.ceil((box.max.getComponent(k) - box.min.getComponent(k)) / cell + 2 * MARGIN) + 1;
    const [nx, ny, nz] = (this.size = [count(0), count(1), count(2)]);
    this.share = new Float32Array(nx * ny * nz);
    this.before = new Float32Array(nx * ny * nz);
    this.room = new Float32Array(nx * ny * nz);
    const field = coreField(CORES[pocket.mould]);
    this.corners((c, x, y, z) => {
      const share = shareWithin(-field(x, y, z) / wide);
      this.room[c] = share < LEAST ? 0 : 1 / share;
    });
    this.borders = this.findBorders();
  }

  private corners(visit: (c: number, x: number, y: number, z: number) => void): void {
    const { from, cell, size: [nx, ny, nz] } = this;
    for (let k = 0, c = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++, c++) visit(c, from.x + i * cell, from.y + j * cell, from.z + k * cell);
  }

  private findBorders(): number[] {
    const { room, size: [nx, ny, nz] } = this, borders: number[] = [];
    for (let k = 0, c = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++, c++) {
          if (room[c] !== 0) continue;
          const near: number[] = [];
          for (let w = Math.max(0, k - 1); w <= Math.min(nz - 1, k + 1); w++)
            for (let v = Math.max(0, j - 1); v <= Math.min(ny - 1, j + 1); v++)
              for (let u = Math.max(0, i - 1); u <= Math.min(nx - 1, i + 1); u++) {
                const other = u + nx * (v + ny * w);
                if (room[other] !== 0) near.push(other);
              }
          if (near.length > 0) borders.push(c, near.length, ...near);
        }
    return borders;
  }

  /** Fills the grid with the particles in and near the pocket. Less than a `mix` of 1 blends it with what lies below the surface. */
  fill(loose: Loose, pose: Pose, surface: Surface, mix: number): void {
    const { share, room, from, size, wide, cell } = this, { place, middle, back: { elements: m } } = pose;
    const to = [0, 1, 2].flatMap((k) => {
      const row = [m[k]!, m[k + 3]!, m[k + 6]!].map((a) => a / cell);
      return [...row, (middle.getComponent(k) - from.getComponent(k)) / cell - row[0]! * place.x - row[1]! * place.y - row[2]! * place.z];
    });
    const found = loose.spread(to, size, wide / cell, (mix * this.much) / (KERNEL * wide ** 3));
    for (let n = 0; n < share.length; n++) share[n] = found[n]! * room[n]!;
    this.before.set(share);
    this.finish(pose, surface, 1 - mix);
  }

  /** The particles have gone back into the pocket. `mix` is how much of the last ones still shows. */
  fade(pose: Pose, surface: Surface, mix: number): void {
    for (let n = 0; n < this.share.length; n++) this.share[n] = mix * this.before[n]!;
    this.finish(pose, surface, 1 - mix);
  }

  /** Adds what lies below the surface, and goes on from the pocket into the corners just outside, which the shader blends with those inside. */
  private finish({ middle, turn }: Pose, surface: Surface, part: number): void {
    const { share, room, borders } = this, p = new THREE.Vector3();
    if (part > 0)
      this.corners((n, x, y, z) => {
        if (room[n] !== 0) share[n]! += part * shareWithin(-aboveSurface(surface, p.set(x, y, z).sub(middle).applyMatrix3(turn)) / this.wide);
      });
    for (let i = 0; i < borders.length; ) {
      const corner = borders[i]!, count = borders[i + 1]!;
      let sum = 0;
      for (let k = 2; k < 2 + count; k++) sum += share[borders[i + k]!]!;
      share[corner] = sum / count;
      i += 2 + count;
    }
    this.version++;
  }
}

/** How much of a kernel of radius 1 lies behind a wall that is `t` away from its middle: 0 at -1, 1 at 1. */
function shareWithin(t: number): number {
  if (t <= -1) return 0;
  if (t >= 1) return 1;
  const q = t * t;
  return 0.5 + (315 / 256) * t * (1 - q * (4 / 3 - q * (6 / 5 - q * (4 / 7 - q / 9))));
}
