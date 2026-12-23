import type { BodyShape, BodyState, CutResult } from "../core/types.ts";
import type { Stiffness } from "../physics/material.ts";
import { levelsOf } from "../physics/schedule.ts";
import { Heap } from "../wasm/heap.ts";

/** Room for everything in the air. A whole jelly has about 450 nodes and 280 cells. */
const MOST_BODIES = 96, MOST_NODES = 16000, MOST_CELLS = 10000;
/** Of one body. */
const MOST_OWN = 1200;
/** Doubles of a `Flyer` in native/src/flight.rs, and where the first of them is that is no whole number. */
const FLYER = 14, FALL = 3, MIDDLE = 6, DRIFT = 9, REACH = 12, SOUND = 13;

/** As in native/src/body.rs: cells hold at least so much jelly, and nodes weigh at least so much of a cell. */
const LEAST_FILL = 0.08, LEAST_MASS = 0.05;
/** The part of its stiffness that a cell keeps when all of it is liquid, as in src/physics/derive.ts. */
const LIQUID = 0.08;
/** As in src/physics/pool.ts: corners that hold hardly any jelly would otherwise swing on by themselves. */
const EMPTY_DRAG = 0.01;

interface Kernel {
  readonly memory: WebAssembly.Memory;
  flock_address(): number;
  pair_size(): number;
  pack_flyer(k: number, cells: number, volume: number, drag: number, scale: number, order: number): void;
  fly(count: number, steps: number, dt: number, shear: number, bulk: number, viscosity: number, slow: number): void;
  look(k: number): void;
  settle_flyer(k: number, cells: number, scale: number): void;
}

/** What follows from a shape alone, for a jelly of size 1. */
interface Weights {
  readonly mass: Float64Array;
  readonly volume: Float64Array;
  readonly drag: Float64Array;
  /** Pairs of cells that share no node, in the order of the sweep. */
  readonly order: Uint32Array;
}

const known = new WeakMap<BodyShape, Weights>();

function weigh(shape: BodyShape): Weights {
  const before = known.get(shape);
  if (before) return before;
  const { cells, fill, nodeRest, cellSize, liquid } = shape.lattice, cube = cellSize ** 3;
  const mass = new Float64Array(nodeRest.length / 3), volume = new Float64Array(fill.length), drag = new Float64Array(fill.length);
  for (let c = 0; c < fill.length; c++) {
    const full = Math.min(1, fill[c]!), held = cube * Math.max(LEAST_FILL, full);
    for (let k = 0; k < 8; k++) mass[cells[8 * c + k]!]! += held / 8;
    volume[c] = held * (1 - (1 - LIQUID) * (liquid?.[c] ?? 0));
    drag[c] = EMPTY_DRAG * (1 - full) ** 4;
  }
  for (let n = 0; n < mass.length; n++) if (mass[n]! > 0) mass[n] = Math.max(mass[n]!, LEAST_MASS * cube);
  const order: number[] = [];
  for (const level of levelsOf(shape.lattice)) {
    order.push(...level);
    // A cell without a partner fills both lanes, which does no harm.
    if (order.length % 2 === 1) order.push(order.at(-1)!);
  }
  const weights = { mass, volume, drag, order: Uint32Array.from(order) };
  known.set(shape, weights);
  return weights;
}

/** A jelly or a piece of one in the air. */
export class Flyer implements BodyState {
  readonly position: Float32Array;
  readonly velocity: Float32Array;
  /** Its centre of mass, the speed of that, and how far away from it a node is at most. */
  readonly middle: [number, number, number] = [0, 0, 0];
  readonly drift: [number, number, number] = [0, 0, 0];
  reach = 0;
  /** Its own gravity, the part of its speed as a whole that the air takes in a second, and how many times firmer it is than others. */
  fall = 0;
  drag = 0;
  firm = 1;
  /** Its place in the lists. */
  index = 0;
  firstNode = 0;
  firstCell = 0;
  firstPair = 0;

  /** `size` is how many times larger it is than its shape. */
  constructor(readonly id: number, readonly shape: BodyShape, readonly size: number) {
    this.position = new Float32Array(shape.lattice.nodeRest.length);
    this.velocity = new Float32Array(shape.lattice.nodeRest.length);
  }

  get nodeCount(): number {
    return this.position.length / 3;
  }
  get cellCount(): number {
    return this.shape.lattice.fill.length;
  }
}

/** Writes the place of a node into `x` and its speed into `v`, both from `at` on. `rest` is where it is in the shape, from the middle of that. */
export type Launch = (rest: readonly [number, number, number], x: Float64Array, v: Float64Array, at: number) => void;

/** Moves all jelly that flies. Nothing in it touches anything else. The work is done in native/src/flight.rs. */
export class Flight {
  readonly bodies = new Map<number, Flyer>();
  private list: Flyer[] = [];
  private nextId = 1;
  private x = new Float64Array(0);
  private prev = new Float64Array(0);
  private v = new Float64Array(0);
  private inverse = new Float64Array(0);
  private creep = new Float64Array(0);
  private pairs = new Float64Array(0);
  private flyers = new Float64Array(0);
  /** For one body on its way in. */
  private readonly own: { cells: Uint32Array; volume: Float64Array; drag: Float64Array; scale: Float64Array; order: Uint32Array };
  private readonly kernel: Kernel;
  private readonly pairSize: number;
  private nodes = 0;
  private cells = 0;
  private pairCount = 0;

  constructor() {
    const heap = new Heap(this);
    this.kernel = heap.kernel as unknown as Kernel;
    this.pairSize = this.kernel.pair_size() / 8;
    // All of the memory at once, so that no list ever moves.
    const { memory } = this.kernel, words = 11 * MOST_NODES + (6 + this.pairSize) * MOST_CELLS + FLYER * MOST_BODIES + 16 * MOST_OWN;
    memory.grow(Math.ceil((8 * words) / 65536) + 1);
    this.x = heap.take(Float64Array, 3 * MOST_NODES);
    this.prev = heap.take(Float64Array, 3 * MOST_NODES);
    this.v = heap.take(Float64Array, 3 * MOST_NODES);
    this.inverse = heap.take(Float64Array, MOST_NODES);
    this.creep = heap.take(Float64Array, 6 * MOST_CELLS);
    this.pairs = heap.take(Float64Array, this.pairSize * MOST_CELLS);
    this.flyers = heap.take(Float64Array, FLYER * MOST_BODIES);
    this.own = {
      cells: heap.take(Uint32Array, 8 * MOST_OWN), volume: heap.take(Float64Array, MOST_OWN), drag: heap.take(Float64Array, MOST_OWN),
      scale: heap.take(Float64Array, MOST_OWN), order: heap.take(Uint32Array, 2 * MOST_OWN),
    };
    new Uint32Array(memory.buffer, this.kernel.flock_address(), 7).set([this.x, this.prev, this.v, this.inverse, this.creep, this.pairs, this.flyers].map(({ byteOffset }) => byteOffset));
  }

  /** Puts a jelly into the air. Returns null when there is no room for it. */
  add(shape: BodyShape, size: number, launch: Launch): Flyer | null {
    if (!this.makeRoom([shape])) return null;
    const body = new Flyer(this.nextId++, shape, size), { nodeRest } = shape.lattice, { mass } = weigh(shape);
    let all = 0;
    const middle = [0, 0, 0];
    mass.forEach((m, n) => {
      all += m;
      for (let k = 0; k < 3; k++) middle[k]! += m * nodeRest[3 * n + k]!;
    });
    this.settleIn(body);
    for (let n = 0; n < mass.length; n++)
      launch([nodeRest[3 * n]! - middle[0]! / all, nodeRest[3 * n + 1]! - middle[1]! / all, nodeRest[3 * n + 2]! - middle[2]! / all], this.x, this.v, 3 * (body.firstNode + n));
    this.creep.fill(0, 6 * body.firstCell, 6 * (body.firstCell + body.cellCount));
    this.kernel.look(body.index);
    this.publish(body, true);
    return body;
  }

  /** Puts the pieces of a cut in the place of a body. They go on as they were. Returns null when there is no room for them. */
  split(id: number, { pieces }: CutResult): Flyer[] | null {
    const whole = this.bodies.get(id);
    if (!whole || !this.makeRoom(pieces.map(({ shape }) => shape))) return null;
    const parts = pieces.map(({ shape, sourceNode }) => {
      const part = new Flyer(this.nextId++, shape, whole.size), { x, v } = this;
      Object.assign(part, { fall: whole.fall, drag: whole.drag, firm: whole.firm });
      this.settleIn(part);
      for (let n = 0; n < sourceNode.length; n++) {
        const from = 3 * (whole.firstNode + sourceNode[n]!), to = 3 * (part.firstNode + n);
        for (let k = 0; k < 3; k++) (x[to + k] = x[from + k]!), (v[to + k] = v[from + k]!);
      }
      this.kernel.settle_flyer(part.index, this.own.cells.byteOffset, this.own.scale.byteOffset);
      this.kernel.look(part.index);
      this.publish(part, true);
      return part;
    });
    this.remove(id);
    return parts;
  }

  remove(id: number): void {
    const gone = this.bodies.get(id);
    if (!gone) return;
    this.bodies.delete(id);
    // The last one takes its number. Its nodes stay unused until `makeRoom` needs them.
    const last = this.list.pop()!;
    if (last === gone) return;
    this.list[gone.index] = last;
    this.flyers.copyWithin(FLYER * gone.index, FLYER * last.index, FLYER * (last.index + 1));
    last.index = gone.index;
  }

  clear(): void {
    this.bodies.clear();
    this.list = [];
    this.nodes = this.cells = this.pairCount = 0;
  }

  /** Changes the speed of each node of a body. */
  push({ firstNode, nodeCount, index }: Flyer, change: (x: number, y: number, z: number, v: Float64Array, at: number) => void): void {
    const { x, v } = this;
    for (let i = 3 * firstNode; i < 3 * (firstNode + nodeCount); i += 3) change(x[i]!, x[i + 1]!, x[i + 2]!, v, i);
    this.kernel.look(index);
    this.publish(this.list[index]!, false);
  }

  /** Moves everything on by `steps` steps of `dt`. */
  step(steps: number, dt: number, { shear, bulk, viscosity, slow }: Stiffness): void {
    const { flyers, list } = this;
    for (const { index, fall, drag, firm } of list) flyers.set([fall, drag, firm], FLYER * index + FALL);
    this.kernel.fly(list.length, steps, dt, shear, bulk, viscosity, slow);
    for (const body of list) this.publish(body, true);
  }

  private publish(body: Flyer, moved: boolean): void {
    const { flyers, x, v } = this, at = FLYER * body.index, first = 3 * body.firstNode, end = first + body.position.length;
    if (flyers[at + SOUND] === 0) return this.rescue(body);
    for (let k = 0; k < 3; k++) (body.middle[k] = flyers[at + MIDDLE + k]!), (body.drift[k] = flyers[at + DRIFT + k]!);
    body.reach = flyers[at + REACH]!;
    if (moved) body.position.set(x.subarray(first, end));
    body.velocity.set(v.subarray(first, end));
  }

  /** Last resort: puts the jelly back in shape where it was last seen. */
  private rescue(body: Flyer): void {
    const { nodeRest } = body.shape.lattice, { middle, drift, size } = body, count = nodeRest.length / 3, mean = [0, 0, 0];
    nodeRest.forEach((a, i) => (mean[i % 3]! += a / count));
    nodeRest.forEach((a, i) => {
      this.x[3 * body.firstNode + i] = middle[i % 3]! + size * (a - mean[i % 3]!);
      this.v[3 * body.firstNode + i] = drift[i % 3]!;
    });
    this.creep.fill(0, 6 * body.firstCell, 6 * (body.firstCell + body.cellCount));
    this.kernel.look(body.index);
    if (this.flyers[FLYER * body.index + SOUND] === 0) throw new RangeError("a jelly has no place");
    this.publish(body, true);
  }

  /** Gives a body its place at the end of the lists, and packs its cells. */
  private settleIn(body: Flyer): void {
    const { shape, size } = body, { lattice } = shape, { mass, volume, drag, order } = weigh(shape), { own, flyers } = this, much = size ** 3;
    Object.assign(body, { index: this.list.length, firstNode: this.nodes, firstCell: this.cells, firstPair: this.pairCount });
    this.list.push(body);
    this.bodies.set(body.id, body);
    this.nodes += mass.length;
    this.cells += volume.length;
    this.pairCount += order.length / 2;
    const at = FLYER * body.index;
    new Uint32Array(flyers.buffer, flyers.byteOffset + 8 * at, 6).set([body.firstNode, mass.length, body.firstCell, volume.length, body.firstPair, order.length / 2]);
    for (let n = 0; n < mass.length; n++) this.inverse[body.firstNode + n] = mass[n]! > 0 ? 1 / (mass[n]! * much) : 0;
    own.cells.set(lattice.cells);
    for (let c = 0; c < volume.length; c++) own.volume[c] = volume[c]! * much;
    own.drag.set(drag);
    own.scale.fill(1 / (4 * lattice.cellSize * size), 0, volume.length);
    own.order.set(order);
    this.kernel.pack_flyer(body.index, own.cells.byteOffset, own.volume.byteOffset, own.drag.byteOffset, own.scale.byteOffset, own.order.byteOffset);
  }

  /** Whether these bodies fit, after the gaps of those that have gone are closed if need be. */
  private makeRoom(shapes: readonly BodyShape[]): boolean {
    const nodes = shapes.reduce((sum, { lattice }) => sum + lattice.nodeRest.length / 3, 0), cells = shapes.reduce((sum, { lattice }) => sum + lattice.fill.length, 0);
    const pairs = shapes.reduce((sum, shape) => sum + weigh(shape).order.length / 2, 0);
    if (shapes.some(({ lattice }) => lattice.fill.length > MOST_OWN) || this.list.length + shapes.length > MOST_BODIES) return false;
    const fits = () => this.nodes + nodes <= MOST_NODES && this.cells + cells <= MOST_CELLS && this.pairCount + pairs <= MOST_CELLS;
    if (!fits()) this.closeUp();
    return fits();
  }

  private closeUp(): void {
    this.nodes = this.cells = this.pairCount = 0;
    const words = new Uint32Array(this.flyers.buffer, this.flyers.byteOffset, 2 * this.flyers.length);
    for (const body of [...this.list].sort((a, b) => a.firstNode - b.firstNode)) {
      const { firstNode, firstCell, firstPair, nodeCount, cellCount, pairSize, index } = { ...body, nodeCount: body.nodeCount, cellCount: body.cellCount, pairSize: this.pairSize };
      const pairCount = words[2 * FLYER * index + 5]!;
      for (const [list, wide, from, to, count] of [
        [this.x, 3, firstNode, this.nodes, nodeCount], [this.v, 3, firstNode, this.nodes, nodeCount], [this.inverse, 1, firstNode, this.nodes, nodeCount],
        [this.creep, 6, firstCell, this.cells, cellCount], [this.pairs, pairSize, firstPair, this.pairCount, pairCount],
      ] as const) list.copyWithin(wide * to, wide * from, wide * (from + count));
      Object.assign(body, { firstNode: this.nodes, firstCell: this.cells, firstPair: this.pairCount });
      words[2 * FLYER * index] = this.nodes;
      words[2 * FLYER * index + 2] = this.cells;
      words[2 * FLYER * index + 4] = this.pairCount;
      this.nodes += nodeCount;
      this.cells += cellCount;
      this.pairCount += pairCount;
    }
  }
}
