import { Heap, type Callbacks, type Kernel } from "../wasm/heap.ts";
import type { Body } from "./body.ts";
import type { Stiffness } from "./material.ts";
import { levelsOf } from "./schedule.ts";

const EMPTY_DRAG = 0.01;
/** In place of a vertex. */
const NONE = 0xffffffff;
/** About as much as a mesh takes per vertex, and how much memory the meshes of bodies that are gone may take. */
const MESH_BYTES = 100;
const ROOM_FOR_WASTE = 8 * 2 ** 20;

/** The arrays that the kernel uses, in the order of `Arrays` in native/src/world.rs. */
const ARRAYS = [
  "x", "prev", "v", "invMass", "cells", "cellVolume", "cellDrag", "cellScale", "gradient", "creep",
  "stretch", "stretchMean", "stretchSpread", "stretchAngle", "nodeStretch", "pairs", "bodies",
  "contactCell", "contactWeight", "contactCorner", "contactPush", "contactInverse", "contactRestNormal", "contactPoint", "contactNormal", "contactArea",
  "tableLoad", "tableAnchor", "tableGrip", "table", "tableOrder", "nodeLevel", "tableLevel", "levelStart", "lastLoad", "joints", "tools", "touches", "clusterStart", "clusterNode", "grabs", "held",
  "lastBody", "lastVertex", "hashHead", "spots", "meshes", "near", "keep", "links", "cellWelded",
] as const satisfies (keyof Pool)[];

/** Lengths of the lists that change during a frame, in the order of `Counts` in native/src/world.rs. */
const COUNTS = ["pairs", "bodies", "table", "joints", "touches", "clusters", "grabs", "near"] as const;

/** Doubles per record of `Body` in native/src/world.rs, and where its first double is. */
const BODY_SIZE = 24;
const BODY_NUMBERS = 5;
/** Doubles per `Joint` in native/src/world.rs. */
const JOINT_SIZE = 28;
/** Doubles per `Mesh` in native/src/world.rs, and per `Spot` in native/src/search.rs. */
const MESH_SIZE = 9;
const SPOT_SIZE = 5;
/** The same number is in native/src/search.rs. */
const HASH_SIZE = 1 << 14;
/** How many other bodies each contact point remembers. Also in native/src/search.rs. */
const SLOTS = 3;

/**
 * Dynamic state of all bodies in contiguous double precision arrays, in memory shared with the compiled
 * kernel. Single precision would lose the tiny per-substep motion of a body that is coming to rest.
 * Any call that lays out or reserves arrays may replace them, so never hold on to one.
 */
export class Pool {
  x = new Float64Array(0);
  prev = new Float64Array(0);
  v = new Float64Array(0);
  invMass = new Float64Array(0);
  /** 8 global node indices per cell. */
  cells = new Uint32Array(0);
  cellVolume = new Float64Array(0);
  /** Extra viscosity of nearly empty cells, relative to the shear stiffness, in seconds. */
  cellDrag = new Float64Array(0);
  /** 1 / (4 cell sizes) */
  cellScale = new Float64Array(0);
  /** Row-major deformation gradient per cell, columns are the rest axes. */
  gradient = new Float64Array(0);
  /** Delayed Green strain per cell: uu, vv, ww, uv, uw, vw. */
  creep = new Float64Array(0);
  /** Largest principal stretch per cell, smoothed in time. */
  stretch = new Float64Array(0);
  /** The same, averaged over the cells around each node. */
  nodeStretch = new Float64Array(0);
  /** Steps on the way from the gradient to the stretch, see `updateStretch`. */
  stretchMean = new Float64Array(0);
  stretchSpread = new Float64Array(0);
  stretchAngle = new Float64Array(0);
  /** 1 for cells with a welded node. */
  cellWelded = new Uint8Array(0);

  contactCell = new Uint32Array(0);
  contactWeight = new Float64Array(0);
  /** Byte offsets of the corners in the arrays of nodes. */
  contactCorner = new Uint32Array(0);
  /** Weight times inverse mass of each corner, and the inverse mass of the point itself. */
  contactPush = new Float64Array(0);
  contactInverse = new Float64Array(0);
  contactRestNormal = new Float64Array(0);
  contactPoint = new Float64Array(0);
  contactNormal = new Float64Array(0);
  /** Recent push per substep on each contact point from the table, which sets how much friction it can bear. */
  tableLoad = new Float64Array(0);
  /** Where each contact point sticks to the table, as x and z. NaN while it is off the table. */
  tableAnchor = new Float64Array(0);
  contactArea = new Float64Array(0);
  /** How well each contact point sticks to the wet table, from 0 (free) to 1. */
  tableGrip = new Float64Array(0);

  /** Records and lists for the kernel. native/src/world.rs has their fields. */
  table = new Uint32Array(0);
  tableOrder = new Uint32Array(0);
  nodeLevel = new Uint32Array(0);
  tableLevel = new Uint32Array(0);
  levelStart = new Uint32Array(0);
  lastLoad = new Float64Array(0);
  joints = new Float64Array(0);
  tools = new Float64Array(0);
  touches = new Uint32Array(0);
  clusterStart = new Uint32Array(0);
  clusterNode = new Uint32Array(0);
  grabs = new Float64Array(0);
  held = new Float64Array(0);
  pairs = new Float64Array(0);
  bodies = new Float64Array(0);
  /**
   * Each contact point remembers the last bodies it came close to: the nearest vertex there, or NONE.
   * `lastLoad` has the recent push per substep, which sets how much friction the contact can bear.
   */
  lastBody = new Uint32Array(0);
  lastVertex = new Uint32Array(0);
  hashHead = new Uint32Array(0);
  spots = new Float64Array(0);
  meshes = new Float64Array(0);
  /** What `Contacts` tells the kernel about pairs of bodies, and the other way round. */
  near = new Float64Array(0);
  keep = new Uint8Array(0);
  links = new Uint32Array(0);
  private order = new Uint32Array(0);

  readonly kernel: Kernel;
  private readonly heap: Heap;
  /** Addresses of the meshes of bodies, in the order of `Mesh` in native/src/world.rs. They come before all arrays. */
  private readonly loaded = new Map<Body, number[]>();
  private loadedEnd = 0;
  /** The bodies whose cells are packed for the sweep. */
  private packed: readonly Body[] | null = null;

  constructor(callbacks: Callbacks) {
    this.heap = new Heap(this, { room_for_joints: (count) => this.reserve("joints", JOINT_SIZE * count), ...callbacks });
    this.kernel = this.heap.kernel;
  }

  /** Lays out the given bodies, keeping the dynamic state of those already in the pool. */
  rebuild(bodies: readonly Body[], fresh: ReadonlySet<Body>): void {
    let nodes = 0;
    let cells = 0;
    let contacts = 0;
    for (const body of bodies) {
      nodes += body.nodeCount;
      cells += body.cellCount;
      contacts += body.contacts.length;
    }
    const old = { x: this.x.slice(), v: this.v.slice(), creep: this.creep.slice(), grip: this.tableGrip.slice(), stretch: this.stretch.slice() };
    const { heap } = this;
    // A search between bodies needs their meshes, and a body alone is never searched.
    this.loadMeshes(bodies.length > 1 ? bodies : []);
    const floats = (length: number) => heap.take(Float64Array, length);
    const words = (length: number) => heap.take(Uint32Array, length);
    // Zeros take time, and some lists are written in full below or by the kernel before it reads them.
    const newFloats = (length: number) => heap.takeAny(Float64Array, length);
    const newWords = (length: number) => heap.takeAny(Uint32Array, length);
    this.x = newFloats(3 * nodes);
    this.prev = floats(3 * nodes);
    this.v = newFloats(3 * nodes);
    this.invMass = newFloats(nodes);
    this.cells = newWords(8 * cells);
    this.cellVolume = newFloats(cells);
    this.cellDrag = newFloats(cells);
    this.cellScale = newFloats(cells);
    this.gradient = floats(9 * cells);
    this.creep = floats(6 * cells);
    this.stretch = newFloats(cells).fill(1);
    this.stretchMean = floats(cells);
    this.stretchSpread = floats(cells);
    this.stretchAngle = floats(cells);
    this.nodeStretch = newFloats(nodes).fill(1);
    this.contactCell = newWords(contacts);
    this.contactWeight = newFloats(8 * contacts);
    this.contactCorner = newWords(8 * contacts);
    this.contactPush = newFloats(8 * contacts);
    this.contactInverse = newFloats(contacts);
    this.contactRestNormal = newFloats(3 * contacts);
    this.contactPoint = floats(3 * contacts);
    this.contactNormal = floats(3 * contacts);
    this.tableLoad = floats(contacts);
    this.tableAnchor = newFloats(2 * contacts).fill(NaN);
    this.contactArea = newFloats(contacts);
    this.tableGrip = floats(contacts);
    this.table = words(2 * contacts);
    this.tableOrder = words(2 * contacts);
    this.nodeLevel = words(nodes);
    this.tableLevel = words(contacts);
    this.levelStart = words(contacts);
    this.bodies = floats(BODY_SIZE * bodies.length);
    // In the worst case no two cells can share a pair.
    this.order = newWords(2 * cells);
    this.pairs = newFloats((cells * this.kernel.pair_size()) / 8);
    this.packed = null;
    this.joints = this.tools = this.grabs = this.held = floats(0);
    this.touches = this.clusterStart = this.clusterNode = words(0);
    this.lastLoad = floats(SLOTS * contacts);
    this.lastBody = words(SLOTS * contacts);
    this.lastVertex = newWords(SLOTS * contacts).fill(NONE);
    this.cellWelded = heap.take(Uint8Array, cells);
    this.hashHead = newWords(HASH_SIZE);
    this.spots = newFloats(SPOT_SIZE * contacts);
    this.meshes = floats(MESH_SIZE * bodies.length);
    this.near = newFloats(2 * bodies.length ** 2);
    this.keep = heap.take(Uint8Array, bodies.length ** 2);
    this.links = newWords(2 * bodies.length ** 2);

    nodes = cells = contacts = 0;
    bodies.forEach((body, index) => {
      this.contactArea.set(body.contactArea, contacts);
      if (fresh.has(body)) {
        this.tableGrip.set(body.startGrip, contacts);
        this.x.set(body.position, 3 * nodes);
        this.v.set(body.velocity, 3 * nodes);
      } else {
        const from = 3 * body.firstNode;
        const to = from + 3 * body.nodeCount;
        this.x.set(old.x.subarray(from, to), 3 * nodes);
        this.v.set(old.v.subarray(from, to), 3 * nodes);
        this.creep.set(old.creep.subarray(6 * body.firstCell, 6 * (body.firstCell + body.cellCount)), 6 * cells);
        this.tableGrip.set(old.grip.subarray(body.firstContact, body.firstContact + body.contacts.length), contacts);
        this.stretch.set(old.stretch.subarray(body.firstCell, body.firstCell + body.cellCount), cells);
      }
      body.index = index;
      body.firstNode = nodes;
      body.firstCell = cells;
      body.firstContact = contacts;

      const { lattice, embedding, surface } = body.shape;
      for (let i = 0; i < body.nodeCount; i++) this.invMass[nodes + i] = body.nodeMass[i] > 0 ? 1 / body.nodeMass[i] : 0;
      for (let i = 0; i < 8 * body.cellCount; i++) this.cells[8 * cells + i] = nodes + lattice.cells[i];
      this.cellVolume.set(body.cellVolume, cells);
      this.cellScale.fill(1 / (4 * lattice.cellSize), cells, cells + body.cellCount);
      // Corners that hold hardly any jelly would otherwise swing on by themselves.
      for (let i = 0; i < body.cellCount; i++) this.cellDrag[cells + i] = EMPTY_DRAG * (1 - Math.min(1, lattice.fill[i])) ** 4;
      for (let i = 0; i < body.contacts.length; i++) {
        const vertex = body.contacts[i];
        this.contactCell[contacts + i] = cells + embedding.cell[vertex];
        cornerWeights(embedding.uvw, vertex * 3, this.contactWeight, 8 * (contacts + i));
        for (let k = 0; k < 3; k++) this.contactRestNormal[3 * (contacts + i) + k] = surface.restNormal[3 * vertex + k];
      }
      nodes += body.nodeCount;
      cells += body.cellCount;
      contacts += body.contacts.length;
    });
    this.sendMeshes(bodies);
    this.point();
    this.kernel.weigh_contacts(0, contacts);
  }

  /** Puts the meshes of these bodies at the start of the memory, where they stay while the arrays behind them change. */
  private loadMeshes(bodies: readonly Body[]): void {
    const { heap, loaded } = this;
    const wanted = new Set(bodies);
    const size = (body: Body) => MESH_BYTES * body.vertexCount;
    let used = 0, wasted = 0;
    for (const body of loaded.keys()) {
      if (wanted.has(body)) used += size(body);
      else wasted += size(body);
    }
    if (loaded.size === 0 || wasted > used + ROOM_FOR_WASTE) {
      loaded.clear();
      heap.reset();
    } else heap.reset(this.loadedEnd);
    for (const body of bodies) {
      if (loaded.has(body)) continue;
      const { surface, embedding } = body.shape;
      loaded.set(body, [
        ...[body.contacts, surface.rest, surface.indices, embedding.cell, embedding.uvw, body.seamless, body.ringStart, body.ringTriangles].map((list) => heap.put(list)),
        heap.take(Float32Array, 3 * body.vertexCount).byteOffset, heap.take(Uint32Array, body.vertexCount).byteOffset,
      ]);
    }
    this.loadedEnd = heap.used;
  }

  private sendMeshes(bodies: readonly Body[]): void {
    const { meshes } = this;
    const words = this.wordsOf(meshes);
    for (const body of bodies) {
      const at = MESH_SIZE * body.index;
      meshes[at] = 1 / body.shape.lattice.cellSize;
      words.set([NONE, body.id, body.sparseContacts, ...(this.loaded.get(body) ?? [])], 2 * at + 4);
    }
  }

  /** Makes room for that many elements in one of the lists, keeping what is in it. */
  reserve(name: "joints" | "tools" | "grabs" | "held", length: number): void;
  reserve(name: "touches" | "clusterStart" | "clusterNode", length: number): void;
  reserve(name: "joints" | "tools" | "grabs" | "held" | "touches" | "clusterStart" | "clusterNode", length: number): void {
    const old = this[name];
    if (old.length >= length) return;
    const room = Math.max(length, 2 * old.length);
    const kept = old.slice();
    if (old instanceof Float64Array) Object.assign(this, { [name]: this.heap.take(Float64Array, room) });
    else Object.assign(this, { [name]: this.heap.take(Uint32Array, room) });
    this[name].set(kept);
    this.point();
  }

  /** A list of doubles seen as words, for records that hold both. */
  wordsOf(list: Float64Array): Uint32Array {
    return this.heap.view(Uint32Array, list);
  }

  setCount(name: (typeof COUNTS)[number], count: number): void {
    const at = this.kernel.world_address() / 4 + ARRAYS.length + COUNTS.indexOf(name);
    new Uint32Array(this.kernel.memory.buffer)[at] = count;
  }

  getCount(name: (typeof COUNTS)[number]): number {
    const at = this.kernel.world_address() / 4 + ARRAYS.length + COUNTS.indexOf(name);
    return new Uint32Array(this.kernel.memory.buffer)[at];
  }

  /** Has the cells packed again before the next sweep, as for another material. */
  unpack(): void {
    this.packed = null;
  }

  /** Packs the cells of the bodies that are awake for the sweep. Cells of different bodies can share a pair. */
  packAwake(bodies: readonly Body[], stiffness: Stiffness, changed: boolean, dt: number): void {
    const awake = bodies.filter((body) => !body.asleep);
    const { packed } = this;
    const same = packed !== null && awake.length === packed.length && awake.every((body, i) => body === packed[i]);
    if (same && !changed) return;
    if (!same) {
      this.packed = awake;
      const levels = awake.map((body) => levelsOf(body.shape.lattice));
      const { order } = this;
      let at = 0;
      for (let level = 0, most = Math.max(0, ...levels.map((l) => l.length)); level < most; level++) {
        awake.forEach((body, i) => {
          for (const cell of levels[i][level] ?? []) order[at++] = body.firstCell + cell;
        });
        // A cell without a partner fills both lanes, which does no harm: they write the same.
        if (at % 2 === 1) order[at] = order[at++ - 1];
      }
      this.kernel.pack(order.byteOffset, at / 2);
    }
    this.kernel.stiffen(stiffness.shear, stiffness.bulk, stiffness.viscosity, stiffness.slow, dt);
  }

  /** Hands what the kernel needs to know about the bodies over to it. */
  send(bodies: readonly Body[]): void {
    const numbers = this.bodies, words = this.wordsOf(numbers);
    this.setCount("bodies", bodies.length);
    for (const body of bodies) {
      const at = BODY_SIZE * body.index;
      words.set([body.firstNode, body.nodeCount, body.firstCell, body.cellCount, body.firstContact, body.contacts.length, +body.asleep, +body.large, +body.loose], 2 * at);
      let to = at + BODY_NUMBERS;
      for (const value of [+body.welded, body.slick, body.seal, body.seal ** 4, body.topSpeed, body.spread]) numbers[to++] = value;
      for (const list of [body.drift, body.low, body.high, body.sinceTouch]) for (let k = 0; k < 3; k++) numbers[to++] = list[k];
      numbers[to] = body.sinceImpact;
    }
  }

  /** Takes back what the kernel changes in a body. */
  receive(bodies: readonly Body[]): void {
    const numbers = this.bodies;
    for (const body of bodies) {
      let from = BODY_SIZE * body.index + BODY_NUMBERS + 2;
      body.seal = numbers[from];
      body.topSpeed = numbers[from + 2];
      body.spread = numbers[from + 3];
      from += 4;
      for (const list of [body.drift, body.low, body.high, body.sinceTouch]) for (let k = 0; k < 3; k++) list[k] = numbers[from++];
      body.sinceImpact = numbers[from];
    }
  }

  /** Tells the kernel where the arrays are. */
  private point(): void {
    const at = new Uint32Array(this.kernel.memory.buffer, this.kernel.world_address(), ARRAYS.length);
    ARRAYS.forEach((name, i) => (at[i] = (this as unknown as Record<string, ArrayBufferView>)[name].byteOffset));
  }
}

export function cornerWeights(uvw: ArrayLike<number>, at: number, out: Float64Array, to: number): void {
  const u = uvw[at], v = uvw[at + 1], w = uvw[at + 2];
  const a = (1 - v) * (1 - w), b = v * (1 - w), c = (1 - v) * w, d = v * w;
  out[to] = (1 - u) * a;
  out[to + 1] = u * a;
  out[to + 2] = (1 - u) * b;
  out[to + 3] = u * b;
  out[to + 4] = (1 - u) * c;
  out[to + 5] = u * c;
  out[to + 6] = (1 - u) * d;
  out[to + 7] = u * d;
}
