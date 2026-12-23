import { MODULE } from "../wasm/skin";
import { CLING, type Loose } from "./loose";

/** Edge of the cells in which the surface is looked for, in gaps. The kernel of a particle grows with it. */
const FINE = 0.6, COARSE = 0.75;
/** The surface ends this far off jelly, or the jelly behind it would be drawn wrongly. */
const OFF = 0.008;
export const MOST_VERTICES = 60000;
const MOST_BLOCKS = 5000;
/** Vertices of jelly that the kernel takes at once. CHUNK in native/skin/src/jelly.rs. */
const CHUNK = 4096;
/** Bytes of a `Motion` in native/skin/src/carry.rs: its speed, two pieces of jelly, and 255 times how much it goes with each. */
export const MOTION = 16;
/** The kernel ends liquid at a table at 0. For liquid in the sky it works this much higher up. */
const LIFT = 64;
/** Edge of the cells in which jelly next to a particle is looked for, in gaps. */
const NEAR = 1.2;

/** The functions of native/skin/src/lib.rs. */
interface Kernel {
  readonly memory: WebAssembly.Memory;
  make(particles: number, vertices: number, blocks: number): number;
  begin(count: number, edge: number): void;
  add_jelly(count: number): void;
  wrap(cell: number, off: number): void;
  carry(gap: number): void;
  forget_codes(): void;
}

/** What the surface is made of. The lists are the memory of the kernel, so nothing is copied on the way to the GPU. */
export type Surface = Pick<Loose, "count" | "place" | "volume" | "kind" | "wall">;

/** With how far its particles are apart. */
export type Divided = Surface & Pick<Loose, "gap">;

/** The surface of a piece of jelly. */
export interface Jelly {
  readonly position: Float32Array;
  readonly normal: Float32Array;
}

/** Finds the surface of loose liquid, see native/skin. */
export class Mesher {
  readonly position: Float32Array;
  readonly normal: Int16Array;
  readonly code: Float32Array;
  readonly index: Uint32Array;
  vertices = 0;
  indices = 0;
  /** Whether `code` has changed. */
  recoded = false;
  /** Lowest and highest corner of a box around it. */
  readonly corners: Float32Array;
  /** How each vertex goes on, see `carry`. */
  readonly motion: Uint8Array;
  private readonly kernel: Kernel;
  private readonly cling: Uint8Array;
  private readonly place: Float32Array;
  private readonly volume: Float32Array;
  private readonly kind: Uint8Array;
  private readonly wall: Float32Array;
  private readonly state: Uint32Array;
  private readonly jellyPlace: Float32Array;
  private readonly jellyNormal: Float32Array;

  /** `codes` has the code of a vertex for each kind of liquid. */
  constructor(particles: number, codes: readonly number[]) {
    const module = new WebAssembly.Module(Uint8Array.from(atob(MODULE), (c) => c.charCodeAt(0)));
    this.kernel = new WebAssembly.Instance(module).exports as unknown as Kernel;
    const lists = this.kernel.make(particles, MOST_VERTICES, MOST_BLOCKS), { buffer } = this.kernel.memory;
    const [place, volume, kind, wall, position, normal, code, index] = new Uint32Array(buffer, lists, 8) as unknown as number[];
    this.place = new Float32Array(buffer, place, 3 * particles);
    this.volume = new Float32Array(buffer, volume, particles);
    this.kind = new Uint8Array(buffer, kind, particles);
    this.wall = new Float32Array(buffer, wall, 4 * particles);
    this.position = new Float32Array(buffer, position, 3 * MOST_VERTICES);
    this.normal = new Int16Array(buffer, normal, 4 * MOST_VERTICES);
    this.code = new Float32Array(buffer, code, MOST_VERTICES);
    this.index = new Uint32Array(buffer, index, 6 * MOST_VERTICES);
    this.state = new Uint32Array(buffer, lists + 32, 17);
    this.corners = new Float32Array(buffer, lists + 40, 6);
    new Float32Array(buffer, lists + 64, 8).set(codes);
    const [jellyPlace, jellyNormal, cling, motion] = new Uint32Array(buffer, lists + 100, 4) as unknown as number[];
    this.jellyPlace = new Float32Array(buffer, jellyPlace, 3 * CHUNK);
    this.jellyNormal = new Float32Array(buffer, jellyNormal, 3 * CHUNK);
    this.cling = new Uint8Array(buffer, cling, CLING * particles);
    this.motion = new Uint8Array(buffer, motion, MOTION * MOST_VERTICES);
  }

  /** `jellies` are all that the liquid could touch, and `flies` says that there is no table. */
  wrap({ count, place, volume, kind, wall }: Surface, gap: number, coarse: boolean, jellies: Iterable<Jelly> = [], flies = false): void {
    const { kernel, jellyPlace, jellyNormal } = this;
    this.place.set(place.subarray(0, 3 * count));
    this.volume.set(volume.subarray(0, count));
    this.kind.set(kind.subarray(0, count));
    this.wall.set(wall.subarray(0, 4 * count));
    if (flies) for (let i = 0; i < count; i++) (this.place[3 * i + 1]! += LIFT), (this.wall[4 * i + 3]! += LIFT * this.wall[4 * i + 1]!);
    kernel.begin(count, NEAR * gap);
    for (const { position, normal } of jellies)
      for (let i = 0; i < position.length; i += 3 * CHUNK) {
        const some = position.subarray(i, i + 3 * CHUNK);
        jellyPlace.set(some);
        if (flies) for (let k = 1; k < some.length; k += 3) jellyPlace[k]! += LIFT;
        jellyNormal.set(normal.subarray(i, i + 3 * CHUNK));
        kernel.add_jelly(some.length / 3);
      }
    kernel.wrap((coarse ? COARSE : FINE) * gap, OFF);
    this.vertices = this.state[0]!;
    this.indices = this.state[1]!;
    this.recoded = this.state[16] !== 0;
    if (!flies) return;
    for (let i = 1; i < 3 * this.vertices; i += 3) this.position[i]! -= LIFT;
    this.corners[1]! -= LIFT;
    this.corners[4]! -= LIFT;
  }

  /** Finds how the vertices of the last surface go on, from `Loose.cling`. */
  carry(cling: Uint8Array, gap: number): void {
    this.cling.set(cling);
    this.kernel.carry(gap);
  }

  /** Has `code` written anew, after somebody else has used it. */
  forgetCodes(): void {
    this.kernel.forget_codes();
  }
}
