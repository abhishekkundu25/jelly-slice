import { MODULE } from "../wasm/puddle";
import type { Thickness } from "./kinds";
import type { Loose } from "./loose";

/** Half the edge of the square of table that puddles can cover, and the cells across it. */
export const PUDDLE_HALF = 7.5;
export const PUDDLE_CELLS = 240;
/** Edge of a cell. */
export const PUDDLE_CELL = (2 * PUDDLE_HALF) / PUDDLE_CELLS;
const CELL = PUDDLE_CELL, AREA = CELL * CELL;
/** Seconds of one step. */
const STEP = 1 / 240;
/** When no more than this goes between any two cells in a step, it is at rest. */
const STILL = 4.5e-5;
/** What goes from cell to cell in a step comes to rest at this. Nobody sees it move any more. */
const CREEP = 1e-7;
/** Cells around the puddle in which it may spread before the next look. */
const MARGIN = 2;
/** Numbers for a cell of the chart, one for each liquid, and the loose particles that there is room for. */
const KINDS = 4, MOST_DROPS = 4096;

/** The compiled code in native/puddle. The first functions give addresses. */
interface Kernel {
  readonly memory: WebAssembly.Memory;
  cells(): number;
  total(): number;
  grip(): number;
  blocked(): number;
  area(): number;
  place(): number;
  volume(): number;
  kind(): number;
  frame(): number;
  tops(): number;
  tiles(): number;
  chart(): number;
  stride(): number;
  hold(kinds: number): void;
  flow(steps: number, spread: number, stand: number, creep: number): number;
  draw(count: number): number;
}
let compiled: WebAssembly.Module | null = null;

export interface Area {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
}

/** What a puddle looked like at some moment. Never changed once made. */
export interface PuddleShot {
  readonly area: Area | null;
  /** The liquids in it, and their depths in the area, one after another. */
  readonly kinds: readonly number[];
  readonly depths: Float32Array;
  readonly bytes: number;
}

/** The puddles as they are drawn: on a piece of the grid around them, and smooth. */
export interface Chart {
  /** All cells of the grid with liquid. */
  readonly area: Area;
  /** The first cell. It can lie outside the grid. */
  readonly x0: number;
  readonly z0: number;
  /** Cells along the edges. */
  readonly wide: number;
  readonly high: number;
  /** No surface is higher. */
  readonly top: number;
  /** The depth of each liquid in each cell, four numbers for a cell. */
  readonly cells: Float32Array;
  /** The greatest height in each tile and those around it. */
  readonly tops: Float32Array;
  /** The places of the tiles that show liquid or its light, and of those that send light there, two numbers for each. */
  readonly tiles: Uint16Array;
}
/** Cells across a tile, as in native/puddle/src/chart.rs. */
export const PUDDLE_TILE = 4;
/** The most tiles. */
export const PUDDLE_TILES = 64 ** 2;

const NOTHING: PuddleShot = { area: null, kinds: [], depths: new Float32Array(0), bytes: 0 };

/**
 * Liquid on the table, as its depth in the cells of a grid. It follows the equation of a thin film that sinks under its
 * own weight: what goes from cell to cell grows with the cube of the depth, so a deep puddle runs and a thin one creeps.
 * Below a certain depth it stands. It goes around jelly and never gets more or less. The compiled code in native/puddle
 * moves it. All lists are views on its memory, which never grows.
 */
export class Puddle {
  /** Whether it is still on its way. */
  moves = false;
  /** Grows when the chart changes. Changes that nobody would see wait until there are more of them. */
  version = 0;
  /** Where the puddles are and look like. Null when there are none. */
  chart: Chart | null = null;
  private readonly kernel: Kernel;
  /** The depths of each liquid, and of all together. */
  private readonly depths: readonly Float32Array[];
  private readonly total: Float32Array;
  /** 1 where jelly stands. */
  private readonly blocked: Uint8Array;
  private readonly bounds: Int32Array;
  private readonly place: Float32Array;
  private readonly volumes: Float32Array;
  private readonly kind: Uint8Array;
  /** The liquids in it. */
  private present: ReadonlySet<number> = new Set();
  private late = 0;
  private shot: PuddleShot = NOTHING;
  private shotVersion = 0;

  constructor(private readonly kinds: readonly Thickness[]) {
    compiled ??= new WebAssembly.Module(Uint8Array.from(atob(MODULE), (c) => c.charCodeAt(0)));
    const kernel = (this.kernel = new WebAssembly.Instance(compiled).exports as unknown as Kernel);
    const { buffer } = kernel.memory, all = PUDDLE_CELLS ** 2;
    this.depths = kinds.map((_, kind) => new Float32Array(buffer, kernel.cells() + 4 * kind * kernel.stride(), all));
    this.total = new Float32Array(buffer, kernel.total(), all);
    this.blocked = new Uint8Array(buffer, kernel.blocked(), all);
    this.bounds = new Int32Array(buffer, kernel.area(), 4);
    this.place = new Float32Array(buffer, kernel.place(), 3 * MOST_DROPS);
    this.volumes = new Float32Array(buffer, kernel.volume(), MOST_DROPS);
    this.kind = new Uint8Array(buffer, kernel.kind(), MOST_DROPS);
    this.area = null;
    // The depth at which it stands is a little different everywhere, as on real stone.
    const grip = new Float32Array(buffer, kernel.grip(), all);
    for (let i = 0; i < all; i++) {
      const x = i % PUDDLE_CELLS, z = Math.floor(i / PUDDLE_CELLS);
      grip[i] = 1 + 0.16 * Math.sin(0.31 * x + 1.7 * Math.sin(0.13 * z)) + 0.16 * Math.sin(0.37 * z + 1.9 * Math.sin(0.17 * x) + 2);
    }
  }

  /** All cells with liquid lie in it, and all that may get some in the next step. Null when there is none. */
  get area(): Area | null {
    const [x0, z0, x1, z1] = this.bounds as unknown as [number, number, number, number];
    return x1 < x0 ? null : { x0, z0, x1, z1 };
  }

  private set area(area: Area | null) {
    this.bounds.set(area ? [area.x0, area.z0, area.x1, area.z1] : [0, 0, -1, -1]);
  }

  clear(): void {
    const { area } = this;
    for (let j = area?.z0 ?? 0; area && j <= area.z1; j++) {
      const from = area.x0 + PUDDLE_CELLS * j, to = area.x1 + 1 + PUDDLE_CELLS * j;
      for (const list of [...this.depths, this.total]) list.fill(0, from, to);
    }
    this.area = null;
    this.hold();
    this.moves = false;
    this.shot = NOTHING;
    this.shotVersion = this.version;
  }

  /** Says which liquids there are. */
  private hold(...kinds: number[]): void {
    this.present = new Set(kinds);
    this.kernel.hold(kinds.reduce((bits, kind) => bits | (1 << kind), 0));
  }

  /** Whether a place is on the grid, less a border that no puddle reaches. */
  reaches(x: number, z: number): boolean {
    return Math.max(Math.abs(x), Math.abs(z)) < PUDDLE_HALF - 0.4;
  }

  depthAt(x: number, z: number): number {
    return this.reaches(x, z) ? this.total[cellAt(x) + PUDDLE_CELLS * cellAt(z)]! : 0;
  }

  /** Adds liquid at a place, spread over the cells around it. */
  add(kind: number, x: number, z: number, volume: number, radius: number): void {
    if (!this.reaches(x, z) || volume <= 0) return;
    const reach = Math.max(CELL, radius);
    const x0 = cellAt(x - reach), x1 = cellAt(x + reach), z0 = cellAt(z - reach), z1 = cellAt(z + reach);
    const shareOf = (i: number, j: number) => Math.max(0, 1.2 - (((i + 0.5) * CELL - PUDDLE_HALF - x) ** 2 + ((j + 0.5) * CELL - PUDDLE_HALF - z) ** 2) / reach ** 2);
    let sum = 0;
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) sum += shareOf(i, j);
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const depth = (volume * shareOf(i, j)) / sum / AREA, at = i + PUDDLE_CELLS * j;
        this.depths[kind]![at]! += depth;
        this.total[at]! += depth;
      }
    const { area } = this;
    this.area = grown({ x0: Math.min(x0, area?.x0 ?? x0), z0: Math.min(z0, area?.z0 ?? z0), x1: Math.max(x1, area?.x1 ?? x1), z1: Math.max(z1, area?.z1 ?? z1) }, area ? 0 : MARGIN);
    if (!this.present.has(kind)) this.hold(...this.present, kind);
    this.moves = true;
    this.shotVersion = -1;
  }

  /** Says where jelly stands, as the vertices of its surface. Call it with every jelly after `unblock`. */
  block(position: Float32Array): void {
    for (let i = 0; i < position.length; i += 3) {
      if (position[i + 1]! > 0.03) continue;
      const x = position[i]!, z = position[i + 2]!;
      if (this.reaches(x, z)) this.blocked[cellAt(x) + PUDDLE_CELLS * cellAt(z)] = 1;
    }
  }

  unblock(): void {
    this.blocked.fill(0);
  }

  update(dt: number): void {
    const { kinds } = this;
    if (!this.moves || !this.area) return;
    this.late = Math.min(this.late + dt, 6 * STEP);
    const steps = Math.floor(this.late / STEP);
    if (steps === 0) return;
    this.late -= steps * STEP;
    // The thickest liquid of a mixture has the say.
    const { spread, stand } = kinds[Math.min(...this.present)]!;
    this.moves = this.kernel.flow(steps, (spread * STEP) / AREA, stand, CREEP) >= STILL;
  }

  /** Brings the chart up to date. Loose liquid that touches a puddle lifts it, so that a stream stands on a foot and not in a sharp corner. */
  show(loose?: Pick<Loose, "count" | "place" | "volume" | "kind">): void {
    const { kernel } = this, count = Math.min(loose?.count ?? 0, MOST_DROPS);
    if (loose && count > 0) {
      this.place.set(loose.place.subarray(0, 3 * count));
      this.volumes.set(loose.volume.subarray(0, count));
      this.kind.set(loose.kind.subarray(0, count));
    }
    if (!kernel.draw(count)) return;
    this.version++;
    const { buffer } = kernel.memory, at = kernel.frame();
    const [x0, z0, wide, high, , tiles] = new Int32Array(buffer, at, 6) as unknown as [number, number, number, number, number, number];
    const [top] = new Float32Array(buffer, at + 24, 1) as unknown as [number];
    const { area } = this;
    this.chart = area && {
      area, x0, z0, wide, high, top,
      cells: new Float32Array(buffer, kernel.chart(), KINDS * wide * high),
      tops: new Float32Array(buffer, kernel.tops(), (wide * high) / PUDDLE_TILE ** 2),
      tiles: new Uint16Array(buffer, kernel.tiles(), 2 * tiles),
    };
  }

  /** All liquid on the table. */
  get volume(): number {
    return this.total.reduce((sum, depth) => sum + depth, 0) * AREA;
  }

  save(): PuddleShot {
    // It may have crept on since, but nobody would see that, and it holds as much.
    if (this.shotVersion === this.version) return this.shot;
    this.shotVersion = this.version;
    const { area } = this;
    if (!area) return (this.shot = NOTHING);
    const wide = area.x1 - area.x0 + 1, high = area.z1 - area.z0 + 1;
    const kinds = [...this.present], depths = new Float32Array(wide * high * kinds.length);
    kinds.forEach((kind, k) => {
      for (let j = 0; j < high; j++) {
        const from = area.x0 + PUDDLE_CELLS * (area.z0 + j);
        depths.set(this.depths[kind]!.subarray(from, from + wide), wide * (j + high * k));
      }
    });
    return (this.shot = { area, kinds, depths, bytes: depths.byteLength });
  }

  load(shot: PuddleShot): void {
    if (shot === this.shot && this.shotVersion === this.version) return;
    this.clear();
    const { area, kinds, depths } = shot;
    this.area = area;
    this.hold(...kinds);
    this.shot = shot;
    this.shotVersion = this.version;
    if (!area) return;
    const wide = area.x1 - area.x0 + 1, high = area.z1 - area.z0 + 1;
    kinds.forEach((kind, k) => {
      const list = this.depths[kind]!;
      for (let j = 0; j < high; j++)
        for (let i = 0; i < wide; i++) {
          const at = area.x0 + i + PUDDLE_CELLS * (area.z0 + j), depth = depths[i + wide * (j + high * k)]!;
          list[at] = depth;
          this.total[at]! += depth;
        }
    });
    this.moves = true;
  }
}

const cellAt = (x: number): number => Math.min(PUDDLE_CELLS - 1, Math.max(0, Math.floor((x + PUDDLE_HALF) / CELL)));

function grown({ x0, z0, x1, z1 }: Area, by: number): Area {
  const last = PUDDLE_CELLS - 1;
  return { x0: Math.max(0, x0 - by), z0: Math.max(0, z0 - by), x1: Math.min(last, x1 + by), z1: Math.min(last, z1 + by) };
}
