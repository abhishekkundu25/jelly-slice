import type * as THREE from "three";
import type { MouldId } from "../core/types";
import { CORES } from "../geometry/core";
import { MOULD_FIELDS } from "../geometry/fields";
import { MODULE } from "../wasm/loose";
import type { Sky } from ".";
import type { Surface } from "./air";
import type { Thickness } from "./kinds";
import { GRAIN, roomIn, type Pocket, type Pose } from "./pocket";
import { PUDDLE_HALF, type Puddle } from "./puddle";
import type { Solid } from "./walls";

/** How far two particles in liquid at rest are apart, and the volume of one. The same as in native/loose/src/world.rs. */
export const GAP = 0.052;
export const PARTICLE = GAP ** 3;
/** Particles that are nearer than this act on each other. */
export const REACH = 2.1 * GAP;
/** There are never more. An opening waits when there is no room. */
export const MOST = 4096;
/**
 * The particles in one place when a pocket becomes particles. `Loose.add` would divide 1.5 in one place into two on top of
 * each other, which burst apart.
 */
export const HEAVY = 1.2;
/** Of the grid for `spread`. */
const MOST_CORNERS = 28 ** 3;
/** Of a pocket, for `placesIn`. */
const MOST_POINTS = 2048;
/** More would only make rounding errors. */
const MOST_SOLIDS = 128, MOST_SIDES = 2048;
/** Part of a particle on the table that goes into the puddle in a second. A thick one stays as a heap for a moment. */
const soak = ({ thick }: Thickness): number => 1 / (0.1 + 0.4 * thick);
/** Less than this part of a particle goes as a whole. */
const CRUMB = 0.12;
/** So far beyond the picture nobody sees liquid any more. */
const BEYOND = 0.3;
/** The height of a table that nothing ever reaches. */
const NOWHERE = -1e6;
/** Bytes of a `Cling` in native/loose/src/cling.rs. */
export const CLING = 48;
/** Whole numbers for a particle in a snapshot, and their units. */
const WORDS = 8, PLACE = 4e-4, SPEED = 2e-3, VOLUME = PARTICLE / 4000;
/** The same as in native/loose/src/world.rs. */
const MOST_MOULDS = 24;
/** The grids of distances to the surface of a mould. Liquid feels a wall from `REACH` on. */
const CELL = 0.07, STEPS = 32000;

/** The functions of native/loose/src/lib.rs. Those without arguments return the address of a list. */
interface Kernel {
  readonly memory: WebAssembly.Memory;
  place(): number;
  speed(): number;
  volume(): number;
  kind(): number;
  wall(): number;
  floor(): number;
  pair(): number;
  close(): number;
  kinds(): number;
  solids(): number;
  sides(): number;
  dry(): number;
  taken(): number;
  moulds(): number;
  form(): number;
  shares(): number;
  spread(count: number): void;
  piece(): number;
  points(): number;
  found(): number;
  within(): number;
  shown_wall(): number;
  shown_volume(): number;
  find_places(points: number, sides: number, wanted: number, start: number): number;
  begin_search(count: number): void;
  search(openings: number, sides: number): void;
  end_search(): void;
  mould_size(): number;
  prepare(): void;
  set_most(count: number): void;
  forget(from: number): void;
  remove(i: number, count: number): void;
  find_pairs(count: number): void;
  pair_count(): number;
  step(count: number, solids: number, dt: number, weight: number, flies: number): number;
  cling(): number;
  tell_cling(count: number, scale: number, fast: number, ahead: number): void;
  feel(count: number, solids: number): void;
}

let compiled: WebAssembly.Module | undefined;

/** How finely loose liquid is divided. */
export interface Level {
  /** How many times larger particles are than `GAP` says. */
  readonly scale: number;
  /** How many times longer the steps of the compiled code are. */
  readonly pace: number;
  /** No more particles than this. */
  readonly most: number;
  /** The part of its thickness that a liquid has. All of it if this is absent. */
  readonly thin?: number;
}
export const FINEST: Level = { scale: 1, pace: 1, most: MOST };
/** The volume of a particle. */
export const particleOf = ({ scale }: Level): number => (scale * GAP) ** 3;

/**
 * Liquid outside the pockets that has not joined a puddle yet, as particles. The compiled code in native/loose moves
 * them. All lists are views on its memory, which never grows, but for `place`, `volume` and `wall` while particles are
 * larger than `GAP`.
 */
export class Loose {
  count = 0;
  place: Float32Array;
  volume: Float32Array;
  readonly kind: Uint8Array;
  /** The wall next to each: its normal, or 0, and its place along that. */
  wall: Float32Array;
  /** What the skin shows of them, see `search`. */
  shownWall: Float32Array;
  shownVolume: Float32Array;
  /** How far two particles in liquid at rest are apart now, and the volume of one. */
  gap = GAP;
  particle = PARTICLE;
  /** The pairs of the last step: two numbers for each, and 1 less their distance by `REACH`, or 0 for more. */
  pairs = 0;
  readonly pair: Uint16Array;
  readonly close: Float32Array;
  private readonly kernel: Kernel;
  private now = FINEST;
  /** `place`, `volume` and `wall` as the compiled code has them. */
  private readonly inner: readonly [place: Float32Array, volume: Float32Array, wall: Float32Array];
  /** `shownWall` and `shownVolume` likewise. */
  private readonly innerShown: readonly [wall: Float32Array, volume: Float32Array];
  private readonly thickness: Float32Array;
  private readonly speed: Float32Array;
  private readonly floor: Float32Array;
  /** How much of each is to run off a jelly now, as it is too thin to move. */
  private readonly dry: Float32Array;
  private readonly solids: Float32Array;
  private readonly sides: Float32Array;
  private readonly taken: Float64Array;
  private readonly form: Float32Array;
  private readonly shares: Float32Array;
  private readonly piece: Float32Array;
  private readonly points: Float32Array;
  private readonly found: Float32Array;
  private readonly within: Float64Array;
  /** A number for each piece, and where that was in the last step. A piece that has changed gets a new one. */
  private keys = new Map<Pocket, { key: number; pose: Pose; takes: number }>();
  private lastKey = 0;
  private readonly moulds = new Map<MouldId, number>();
  private seed = 1;
  /** Of the pieces that liquid is near to, in the order of the compiled code: their numbers in the last call. */
  near: readonly number[] = [];

  constructor(private readonly kinds: readonly Thickness[]) {
    compiled ??= new WebAssembly.Module(Uint8Array.from(atob(MODULE), (c) => c.charCodeAt(0)));
    const kernel = (this.kernel = new WebAssembly.Instance(compiled).exports as unknown as Kernel);
    const { buffer } = kernel.memory;
    kernel.prepare();
    this.speed = new Float32Array(buffer, kernel.speed(), 3 * MOST);
    this.kind = new Uint8Array(buffer, kernel.kind(), MOST);
    this.inner = [new Float32Array(buffer, kernel.place(), 3 * MOST), new Float32Array(buffer, kernel.volume(), MOST), new Float32Array(buffer, kernel.wall(), 4 * MOST)];
    [this.place, this.volume, this.wall] = this.inner;
    this.floor = new Float32Array(buffer, kernel.floor(), MOST);
    this.dry = new Float32Array(buffer, kernel.dry(), MOST);
    this.pair = new Uint16Array(buffer, kernel.pair(), 60 * MOST);
    this.close = new Float32Array(buffer, kernel.close(), 30 * MOST);
    this.solids = new Float32Array(buffer, kernel.solids(), SOLID * MOST_SOLIDS);
    this.sides = new Float32Array(buffer, kernel.sides(), 4 * MOST_SIDES);
    this.taken = new Float64Array(buffer, kernel.taken(), MOST_SOLIDS);
    this.form = new Float32Array(buffer, kernel.form(), 17);
    this.shares = new Float32Array(buffer, kernel.shares(), MOST_CORNERS);
    this.piece = new Float32Array(buffer, kernel.piece(), 28);
    this.points = new Float32Array(buffer, kernel.points(), 3 * MOST_POINTS);
    this.found = new Float32Array(buffer, kernel.found(), 3 * MOST);
    this.within = new Float64Array(buffer, kernel.within(), 4);
    this.innerShown = [new Float32Array(buffer, kernel.shown_wall(), 4 * MOST), new Float32Array(buffer, kernel.shown_volume(), MOST)];
    [this.shownWall, this.shownVolume] = this.innerShown;
    this.thickness = new Float32Array(buffer, kernel.kinds(), 2 * kinds.length);
    this.tellKinds();
  }

  get level(): Level {
    return this.now;
  }

  /**
   * Divides liquid more or less finely from now on. There must be none, unless only the most of it changes. The compiled code is made for one size of
   * particles. It gets everything in units that are as much larger, in which only gravity and the liquid are others. In the
   * same way it takes longer steps with a longer unit of time.
   */
  refine(level: Level): void {
    if (level === this.now) return;
    const { scale, pace, thin } = this.now;
    if (level.scale === scale && level.pace === pace && level.thin === thin) {
      this.now = level;
      this.kernel.set_most(level.most);
      return;
    }
    if (this.count > 0) throw new RangeError("particles cannot change their size");
    this.now = level;
    this.gap = level.scale * GAP;
    this.particle = particleOf(level);
    [this.place, this.volume, this.wall] = this.isFinest ? this.inner : (this.inner.map(({ length }) => new Float32Array(length)) as unknown as typeof this.inner);
    [this.shownWall, this.shownVolume] = this.isFinest ? this.innerShown : (this.innerShown.map(({ length }) => new Float32Array(length)) as unknown as typeof this.innerShown);
    this.moulds.clear();
    this.tellKinds();
    this.kernel.set_most(level.most);
  }

  /** Whether the lists here are those of the compiled code. */
  private get isFinest(): boolean {
    return this.now === FINEST;
  }

  private tellKinds(): void {
    const { scale, pace, thin = 1 } = this.now;
    this.thickness.set(this.kinds.flatMap(({ thick, tension }) => [(thin * thick * pace) / scale ** 2, (tension * pace ** 2) / scale ** 3]));
  }

  /** Tells the compiled code where the particles are, if it does not share the lists. */
  private tell(): void {
    if (this.isFinest) return;
    const { count, now: { scale }, inner: [place, volume] } = this, much = scale ** 3;
    for (let i = 0; i < 3 * count; i++) place[i] = this.place[i]! / scale;
    for (let i = 0; i < count; i++) volume[i] = this.volume[i]! / much;
  }

  /** The other way round. What rests must not creep by rounding. */
  private hear(): void {
    if (this.isFinest) return;
    const { count, now: { scale }, inner: [place, volume, wall] } = this, much = scale ** 3;
    for (let i = 0; i < 3 * count; i++) if (Math.fround(this.place[i]! / scale) !== place[i]) this.place[i] = place[i]! * scale;
    for (let i = 0; i < count; i++) if (Math.fround(this.volume[i]! / much) !== volume[i]) this.volume[i] = volume[i]! * much;
    this.wall.set(wall.subarray(0, 4 * count));
    for (let i = 3; i < 4 * count; i += 4) this.wall[i]! *= scale;
  }

  clear(): void {
    this.count = this.pairs = 0;
  }

  get total(): number {
    let sum = 0;
    for (let i = 0; i < this.count; i++) sum += this.volume[i]!;
    return sum;
  }

  /** Returns whether there was room for it. More than fits into one particle becomes several, next to each other. */
  add(kind: number, volume: number, x: number, y: number, z: number, vx: number, vy: number, vz: number): boolean {
    if (this.count >= this.now.most) return false;
    const parts = Math.min(Math.max(1, Math.round(volume / this.particle)), this.now.most - this.count), wide = parts === 1 ? 0 : this.gap * Math.cbrt(parts);
    const { scale, pace } = this.now, fast = pace / scale;
    for (let k = 0; k < parts; k++) {
      const i = this.count++;
      this.kind[i] = kind;
      this.volume[i] = volume / parts;
      this.place.set([x + wide * this.random(), y + wide * this.random(), z + wide * this.random()], 3 * i);
      this.speed.set([vx * fast, vy * fast, vz * fast], 3 * i);
      this.wall.fill(0, 4 * i, 4 * i + 4);
      this.kernel.forget(i);
    }
    return true;
  }

  /** Returns how much volume the pocket of each piece has taken in. Below there is the table, or only the sky. */
  step(dt: number, weight: number, solids: readonly Solid[], below: Puddle | Sky): Float64Array {
    const taken = new Float64Array(solids.length), puddle = "depthAt" in below ? below : null;
    if (!puddle) this.leave(below as Sky, dt);
    else if (weight > 0) this.settle(dt, puddle);
    if (this.count === 0) {
      this.pairs = 0;
      return taken;
    }
    const near = (this.near = this.describe(solids)), { scale, pace } = this.now;
    for (let i = 0; i < this.count; i++) {
      const y = this.place[3 * i + 1]!;
      this.floor[i] = !puddle ? NOWHERE : y < 0.5 ? puddle.depthAt(this.place[3 * i]!, this.place[3 * i + 2]!) / scale : 0;
    }
    this.tell();
    this.count = this.kernel.step(this.count, near.length, dt / pace, (weight * pace ** 2) / scale, +!puddle);
    this.hear();
    this.pairs = this.kernel.pair_count();
    near.forEach((number, k) => (taken[number] = this.taken[k]! * scale ** 3));
    return taken;
  }

  /** Moves so many particles that nobody sees, while there are no others. Returns how many milliseconds that took. */
  rehearse(count: number, weight: number, puddle: Puddle): number {
    const wide = Math.ceil(Math.cbrt(count)), { gap, particle, seed } = this;
    let start = 0;
    for (let i = 0; i < count; i++) {
      const x = (i % wide) * gap, y = (Math.floor(i / wide) % wide) * gap, z = Math.floor(i / wide ** 2) * gap;
      // Turns and shears, so that thickness has something to do.
      this.add(0, particle, x, 1 + y, z, 6 * y, -3 * x, 2 * y);
    }
    this.seed = seed;
    // The first step wakes the processor up, and would seem slow.
    for (let i = 0; i < 2; i++) {
      start = performance.now();
      this.step(1 / 60, weight, [], puddle);
    }
    const took = performance.now() - start;
    this.clear();
    return took;
  }

  /**
   * How much liquid there is at the corners of a grid of `size`, where a particle counts `much * volume * (1 - r²)³` up to
   * `wide` cells away, which is less than 2. `to` has three rows of four that turn a place in the world into one in cells.
   * The list is good until the next call.
   */
  spread(to: readonly number[], size: readonly [number, number, number], wide: number, much: number): Float32Array {
    const corners = size[0] * size[1] * size[2];
    if (corners > MOST_CORNERS) throw new RangeError("grid too large");
    const { scale } = this.now;
    this.form.set([...to.map((a, i) => (i % 4 === 3 ? a : a * scale)), ...size, wide, much * scale ** 3]);
    this.kernel.spread(this.count);
    return this.shares.subarray(0, corners);
  }

  /**
   * Places at rest for up to `wanted` particles, packed xyz, that fill what lies below the surface in a pocket. The list is
   * good until the next call.
   */
  placesIn({ mould, points, volume, sides }: Pocket, pose: Pose, { slope, height, curve }: Surface, wanted: number): Float32Array {
    const { scale } = this.now, inner = (a: number) => a / scale;
    this.points.set(this.isFinest ? points : points.map(inner));
    this.piece.set([...rowsOf(pose.turn), ...[...pose.place, ...pose.middle].map(inner), 0, this.mould(mould), GRAIN / scale, ...slope, height / scale, ...curve.map((a) => a * scale)]);
    sides.forEach(({ normal, reach }, k) => this.sides.set([...normal, reach / scale], 4 * k));
    const found = this.found.subarray(0, 3 * this.kernel.find_places(points.length / 3, sides.length, wanted, Math.cbrt(volume / wanted) / scale));
    return this.isFinest ? found : found.map((a) => a * scale);
  }

  /**
   * Finds the particles in open pockets, and what of them the skin shows. Tells for each pocket how much volume there is in
   * it, and the middle of that.
   */
  search(pieces: Iterable<Pick<Solid, "pocket" | "pose" | "reach">>, tell: (number: number, volume: number, x: number, y: number, z: number) => void): void {
    const { count, now: { scale } } = this, inner = (a: number) => a / scale;
    this.kernel.begin_search(count);
    let number = 0;
    for (const { pocket: { mould, openings, sides }, pose: { back, place, middle }, reach } of pieces) {
      const turned = back.clone().transpose(), planes = openings.flatMap(({ side: { normal, reach: far } }) => {
        const across = normal.clone().applyMatrix3(turned), long = across.length();
        return [...normal, far / scale, ...across.divideScalar(long), long];
      });
      this.piece.set([...rowsOf(back), ...[...place, ...middle, reach].map(inner), this.mould(mould)]);
      this.sides.set([...planes, ...sides.flatMap(({ normal, reach: far }) => [...normal, far / scale])]);
      this.kernel.search(openings.length, sides.length);
      const [volume, x, y, z] = this.within as unknown as [number, number, number, number], one = scale / (volume || 1);
      tell(number++, volume * scale ** 3, place.x + x * one, place.y + y * one, place.z + z * one);
    }
    this.kernel.end_search();
    if (this.isFinest) return;
    const { shownWall, shownVolume, innerShown: [wall, volume] } = this;
    shownWall.set(wall.subarray(0, 4 * count));
    for (let i = 0; i < count; i++) (shownWall[4 * i + 3]! *= scale), (shownVolume[i] = volume[i]! * scale ** 3);
  }

  /** Finds the walls next to all particles without a step, for `cling`. */
  feel(solids: readonly Solid[]): void {
    this.near = this.describe(solids);
    this.kernel.feel(this.count, this.near.length);
  }

  /** How each particle goes on, for a picture that is drawn `ahead` seconds later. The pieces have the numbers of `near`. */
  cling(ahead: number): Uint8Array {
    const { scale, pace } = this.now;
    this.kernel.tell_cling(this.count, scale, scale / pace, ahead / pace);
    return new Uint8Array(this.kernel.memory.buffer, this.kernel.cling(), CLING * this.count);
  }

  save(): Int16Array {
    const shot = new Int16Array(WORDS * this.count), { scale, pace } = this.now, fast = scale / pace;
    for (let i = 0; i < this.count; i++) {
      for (let k = 0; k < 3; k++) {
        shot[WORDS * i + k] = this.place[3 * i + k]! / PLACE;
        shot[WORDS * i + 3 + k] = Math.max(-32000, Math.min(32000, (this.speed[3 * i + k]! * fast) / SPEED));
      }
      shot[WORDS * i + 6] = Math.min(32000, Math.round(this.volume[i]! / (VOLUME * scale ** 3)));
      shot[WORDS * i + 7] = this.kind[i]!;
    }
    return shot;
  }

  load(shot: Int16Array): void {
    this.count = shot.length / WORDS;
    this.wall.fill(0);
    this.inner[2].fill(0);
    const { scale, pace } = this.now, fast = pace / scale;
    for (let i = 0; i < this.count; i++) {
      for (let k = 0; k < 3; k++) {
        this.place[3 * i + k] = shot[WORDS * i + k]! * PLACE;
        this.speed[3 * i + k] = shot[WORDS * i + 3 + k]! * SPEED * fast;
      }
      this.volume[i] = shot[WORDS * i + 6]! * VOLUME * scale ** 3;
      this.kind[i] = shot[WORDS * i + 7]!;
      this.kernel.forget(i);
    }
    this.tell();
    this.kernel.find_pairs(this.count);
    this.pairs = this.kernel.pair_count();
  }

  /** -0.5 to 0.5. */
  private random(): number {
    return (this.seed = (this.seed * 48271) % 2147483647) / 2147483647 - 0.5;
  }

  /** The last one takes its place. */
  private drop(i: number): void {
    this.kernel.remove(i, this.count--);
    if (this.isFinest) return;
    const last = this.count;
    this.place.copyWithin(3 * i, 3 * last, 3 * last + 3);
    this.volume[i] = this.volume[last]!;
    this.wall.copyWithin(4 * i, 4 * last, 4 * last + 4);
  }

  /** Writes down the pieces that liquid is near to, and returns their numbers. */
  private describe(solids: readonly Solid[]): number[] {
    const { place, count, now: { scale, pace } } = this, near: number[] = [];
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < 3 * count; i++) low[i % 3] = Math.min(low[i % 3]!, place[i]!), high[i % 3] = Math.max(high[i % 3]!, place[i]!);
    const keys = new Map<Pocket, { key: number; pose: Pose; takes: number }>();
    let sides = 0;
    solids.forEach((solid, number) => {
      const { pocket, pose, last, took, reach, takes } = solid, middle = pose.place.toArray();
      const away = Math.hypot(...middle.map((p, k) => Math.max(0, low[k]! - p, p - high[k]!)));
      // A piece may be about to be hit, or to hit.
      if (away > reach + 0.5 || near.length === MOST_SOLIDS || sides + pocket.sides.length > MOST_SIDES) return;
      const at = SOLID * near.length, back = pose.back.elements, turn = last.turn.elements;
      const row = (m: ArrayLike<number>, i: number) => [m[i]!, m[i + 3]!, m[i + 6]!];
      const rows = [0, 1, 2].flatMap((i) => row(back, i));
      // Where a place was before: last.place + last.turn * back * (p - place).
      const turning = [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => {
        const was = [0, 1, 2].reduce((sum, k) => sum + turn[i + 3 * k]! * rows[3 * k + j]!, 0);
        return pose === last ? 0 : ((i === j ? 1 : 0) - was) / took;
      }));
      const drift = last.place.toArray().map((p, k) => (pose === last ? 0 : (middle[k]! - p) / took));
      const taking = !takes ? 0 : pocket.openings.length > 0 && pocket.volume < roomIn(pocket) ? 1 : 2, known = this.keys.get(pocket);
      const key = known?.takes === taking ? known.key : (this.lastKey = (this.lastKey + 1) % 2 ** 24);
      // It may have been put elsewhere since, together with the liquid in it.
      const jump = !known || known.pose === last ? 0 : known.pose.place.distanceTo(last.place) + reach * Math.hypot(...turn.map((a, i) => a - known.pose.turn.elements[i]!));
      keys.set(pocket, { key, pose, takes: taking });
      const inner = (a: number) => a / scale;
      this.solids.set([...middle.map(inner), reach / scale, ...rows, ...pose.middle.toArray().map(inner), ...turning.map((a) => a * pace), ...drift.map((a) => (a * pace) / scale), this.mould(pocket.mould), taking, sides, pocket.sides.length, key, jump / scale], at);
      for (const { normal, reach: far } of pocket.sides) this.sides.set([normal.x, normal.y, normal.z, far / scale], 4 * sides++);
      near.push(number);
    });
    this.keys = keys;
    return near;
  }

  /** The number of a mould for the compiled code, which gets its shape when somebody first asks. That takes a millisecond. */
  mould(id: MouldId): number {
    const known = this.moulds.get(id);
    if (known !== undefined) return known;
    const number = this.moulds.size;
    if (number >= MOST_MOULDS) throw new RangeError("the kernel has no room for another mould");
    const at = this.kernel.moulds() + number * this.kernel.mould_size(), { buffer } = this.kernel.memory;
    const { field, low, high } = MOULD_FIELDS[id], { scale } = this.now, reach = scale * REACH, from = low.map((a) => a - reach), blobs = CORES[id];
    const size = low.map((a, k) => Math.ceil((high[k]! - a + 2 * reach) / CELL) + 1) as [number, number, number], [nx, ny, nz] = size;
    new Float32Array(buffer, at, HEAD).set([...from, CELL].map((a) => a / scale));
    new Float32Array(buffer, at + 16, HEAD - 4).set([...size, blobs.length, ...blobs.flatMap(({ at, radii, major = 0 }) => [...at, ...radii, major].map((a) => a / scale))]);
    const grid = new Int16Array(buffer, at + 4 * HEAD, nx * ny * nz);
    for (let z = 0, c = 0; z < nz; z++)
      for (let y = 0; y < ny; y++)
        for (let x = 0; x < nx; x++) grid[c++] = STEPS * Math.max(-1, Math.min(1, field(from[0]! + CELL * x, from[1]! + CELL * y, from[2]! + CELL * z) / scale));
    this.moulds.set(id, number);
    return number;
  }

  /** Gives up the lowest particles until there is room for so many. */
  makeRoom(wanted: number): void {
    const { count, place, now: { most } } = this, over = Math.ceil(count + wanted - most);
    if (over <= 0) return;
    const low = Array.from({ length: count }, (_, i) => i).sort((a, b) => place[3 * a + 1]! - place[3 * b + 1]!).slice(0, over);
    // Those behind first, as the last one always takes the place of the one that goes.
    for (const i of low.sort((a, b) => b - a)) this.drop(i);
  }

  /** What has fallen out of the picture is gone, and so is what has left it to the side. The rest is slowed down by the air. */
  private leave({ x, y, drag }: Sky, dt: number): void {
    const { place, speed } = this, keep = Math.exp(-drag * dt);
    if (keep < 1) for (let i = 0; i < 3 * this.count; i++) speed[i]! *= keep;
    for (let i = this.count - 1; i >= 0; i--) if (place[3 * i + 1]! < -y - BEYOND || Math.abs(place[3 * i]!) > x + BEYOND) this.drop(i);
  }

  /** What lies on the table, or is too thin on a jelly, goes over into the puddle. */
  private settle(dt: number, puddle: Puddle): void {
    const { place, volume, kind, dry, gap, particle, now: { scale, pace } } = this, whole = pace * scale ** 3, edge = PUDDLE_HALF - 0.5, stays = this.kinds.map((one) => Math.exp(-soak(one) * dt));
    for (let i = this.count - 1; i >= 0; i--) {
      // Nobody sees what lands farther away, but it must not be lost.
      const x = Math.max(-edge, Math.min(edge, place[3 * i]!)), z = Math.max(-edge, Math.min(edge, place[3 * i + 2]!));
      const lies = place[3 * i + 1]! < 0.5 && place[3 * i + 1]! < puddle.depthAt(x, z) + 0.9 * gap;
      let gone = dry[i]! * whole;
      if (lies) gone += volume[i]! * (1 - stays[kind[i]!]!);
      if (gone === 0) continue;
      volume[i] = volume[i]! - gone;
      const crumb = volume[i]! < CRUMB * particle;
      if (crumb) gone += volume[i]!;
      puddle.add(kind[i]!, x, z, gone, 0.8 * gap);
      if (crumb) this.drop(i);
    }
  }
}

const rowsOf = ({ elements: m }: THREE.Matrix3): number[] => [0, 1, 2].flatMap((k) => [m[k]!, m[k + 3]!, m[k + 6]!]);

/** Numbers of a `Solid`, and of a `Mould` before its grid. See native/loose/src/walls.rs. */
const SOLID = 34, HEAD = 29;
