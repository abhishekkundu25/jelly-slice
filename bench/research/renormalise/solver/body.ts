import type { BodyShape, BodyState } from "../../../../src/core/types.ts";

const MIN_FILL = 0.08;
/** Lightest node, as a share of a full cell. Lighter ones would be flung about by any contact in their cell. */
const MIN_NODE_MASS = 0.05;
/** Contact points closer than this share of a cell, with the same facing, are merged. */
const CONTACT_SPACING = 0.12;
/** The same for the points that are tested against other bodies, which cost far more. */
const SPARSE_SPACING = 1.25;
/** Bodies with at least this many cells are heavy and few, so they get closer points. Fewer let them sink into each other. */
const LARGE = 200;
const LARGE_SPARSE_SPACING = 0.7;

export const Against = { Table: 0, Jelly: 1, Tool: 2 } as const;

/** What a coarse shape takes over from the reference instead of working it out from its own cells. */
export interface Inherited {
  readonly shape: BodyShape;
  readonly nodeMass: Float64Array;
  readonly cellVolume: Float64Array;
  /** Extra viscosity of the nearly empty fine cells in each cell. */
  readonly cellDrag: Float64Array;
  /** For each fine cell the cell it lies in, its volume, and `easeOf` it. */
  readonly fine: { readonly wide: Uint32Array; readonly volume: Float64Array; readonly ease: Float64Array };
  /** For each fine node a cell around it, and the shares of its corners. */
  readonly nodes: { readonly cell: Uint32Array; readonly weights: Float64Array };
  /** How many fine cells fit along an edge. */
  readonly factor: number;
  /** The fine body. Its contact points are vertices of the skin that both lattices share. */
  readonly body: Body;
}
export const inheritedOf = new WeakMap<BodyShape, Inherited>();

/** One piece of jelly: its public state plus everything derived once from its rest shape. */
export class Body implements BodyState {
  readonly id: number;
  readonly shape: BodyShape;
  readonly position: Float32Array;
  readonly velocity: Float32Array;

  readonly nodeCount: number;
  readonly cellCount: number;
  readonly vertexCount: number;
  readonly mass: number;
  /** Heavy enough to press through a contact, like a whole jelly or half of one. */
  readonly large: boolean;
  readonly nodeMass: Float64Array;
  readonly cellVolume: Float64Array;
  readonly inherited?: Inherited;
  /** Surface vertices used as contact points. The first `sparseContacts` of them are well spread. */
  readonly contacts: Uint32Array;
  readonly sparseContacts: number;
  /** Rest area of the skin around each contact point that faces the same way. */
  readonly contactArea: Float64Array;
  /** The first vertex at the same rest position, which closes the seams between Skin and Cut. */
  readonly seamless: Uint32Array;
  /** Triangles around each seamless vertex: ringTriangles[ringStart[v] .. ringStart[v + 1]). */
  readonly ringStart: Uint32Array;
  readonly ringTriangles: Uint32Array;
  /** Triangles grouped by the cell of their first vertex. */
  readonly cellTriangleStart: Uint32Array;
  readonly cellTriangles: Uint32Array;
  /** Deformed surface. A vertex is up to date only if its stamp matches the current contact search. */
  readonly surfacePosition: Float32Array;
  readonly vertexStamp: Uint32Array;

  /** Offsets into the pool. */
  firstNode = 0;
  firstCell = 0;
  firstContact = 0;

  readonly low = new Float64Array(3);
  readonly high = new Float64Array(3);
  topSpeed = 0;
  /** Mean velocity, and how much the velocity of any part differs from it at most. */
  readonly drift = new Float64Array(3);
  spread = 0;
  /** Result of the latest search around a point by `Contacts`. */
  nearestVertex = -1;
  nearestDistance = 0;
  asleep = false;
  quietTime = 0;
  calmTime = 0;
  /** Contact points when `quietTime` was last zero. */
  readonly stillPosition: Float64Array;
  held = false;
  /** Still joined to another piece by the rest of a cut. */
  welded = false;
  /** How well the foot keeps air out of the film under it, 0 to 1. */
  seal = 0;
  /** Seconds for which the foot still glides on the water that a finished cut let in. */
  slick = 0;
  /** How well each contact point stuck to the table before the cut that made this body. */
  readonly startGrip: Float64Array;
  tearCooldown = 0;
  /** Seconds since the body last touched the table, jelly or a tool, indexed by `Against`. */
  readonly sinceTouch = new Float64Array([1, 1, 1]);
  sinceImpact = 1;

  constructor(id: number, shape: BodyShape) {
    this.id = id;
    this.shape = shape;
    const { surface, lattice, embedding } = shape;
    this.nodeCount = lattice.nodeRest.length / 3;
    this.cellCount = lattice.fill.length;
    this.vertexCount = embedding.cell.length;
    this.position = new Float32Array(3 * this.nodeCount);
    this.velocity = new Float32Array(3 * this.nodeCount);
    this.surfacePosition = new Float32Array(3 * this.vertexCount);
    this.vertexStamp = new Uint32Array(this.vertexCount);

    this.nodeMass = new Float64Array(this.nodeCount);
    this.cellVolume = new Float64Array(this.cellCount);
    const cube = lattice.cellSize ** 3;
    for (let c = 0; c < this.cellCount; c++) {
      const volume = cube * Math.min(1, Math.max(MIN_FILL, lattice.fill[c]));
      this.cellVolume[c] = volume;
      for (let k = 0; k < 8; k++) this.nodeMass[lattice.cells[c * 8 + k]] += volume / 8;
    }
    let mass = 0;
    for (let i = 0; i < this.nodeCount; i++) {
      if (this.nodeMass[i] > 0) this.nodeMass[i] = Math.max(this.nodeMass[i], MIN_NODE_MASS * cube);
      mass += this.nodeMass[i];
    }

    const own = (this.inherited = inheritedOf.get(shape));
    if (own) {
      this.nodeMass.set(own.nodeMass);
      this.cellVolume.set(own.cellVolume);
      mass = own.nodeMass.reduce((sum, m) => sum + m, 0);
    }
    this.mass = mass;

    const triangleCount = surface.indices.length / 3;
    const corners = surface.indices;
    const seamless = closeSeams(surface.rest);
    this.seamless = seamless;
    [this.ringStart, this.ringTriangles] = group(corners.length, this.vertexCount, (i) => seamless[corners[i]], (i) => (i / 3) | 0);
    [this.cellTriangleStart, this.cellTriangles] = group(
      triangleCount, this.cellCount, (t) => embedding.cell[corners[t * 3]], (t) => t,
    );
    if (own) ({ contacts: this.contacts, sparseContacts: this.sparseContacts, contactArea: this.contactArea, large: this.large } = own.body);
    else {
      this.large = this.cellCount >= LARGE;
      [this.contacts, this.sparseContacts] = pickContacts(shape, this.cellCount, this.vertexCount);
      this.contactArea = measureContacts(shape, this.contacts, this.cellCount);
    }
    this.startGrip = new Float64Array(this.contacts.length);
    this.stillPosition = new Float64Array(3 * this.contacts.length);
  }

  /** Makes a body that was removed ready to come back at rest. */
  revive(): void {
    this.velocity.fill(0);
    this.drift.fill(0);
    this.startGrip.fill(0);
    this.sinceTouch.fill(1);
    this.topSpeed = this.spread = this.slick = this.seal = this.tearCooldown = 0;
    this.sinceImpact = 1;
    this.held = this.welded = false;
    this.wake();
  }

  wake(): void {
    this.asleep = false;
    this.quietTime = 0;
    this.calmTime = 0;
  }
}

function closeSeams(rest: Float32Array): Uint32Array {
  const count = rest.length / 3;
  const bits = new Int32Array(rest.buffer, rest.byteOffset, rest.length);
  const size = 2 ** Math.ceil(Math.log2(2 * count + 1));
  const slots = new Int32Array(size).fill(-1);
  const first = new Uint32Array(count);
  for (let v = 0; v < count; v++) {
    const o = 3 * v;
    let slot = Math.imul(Math.imul(Math.imul(bits[o], 73856093) ^ bits[o + 1], 19349663) ^ bits[o + 2], 83492791);
    slot = (slot ^ (slot >>> 15)) & (size - 1);
    for (; ; slot = (slot + 1) & (size - 1)) {
      const other = slots[slot];
      if (other < 0) {
        slots[slot] = v;
        first[v] = v;
        break;
      }
      if (rest[3 * other] === rest[o] && rest[3 * other + 1] === rest[o + 1] && rest[3 * other + 2] === rest[o + 2]) {
        first[v] = other;
        break;
      }
    }
  }
  return first;
}

/** Compressed lists: the values of all items that share a key are stored together. */
function group(
  itemCount: number, keyCount: number, keyOf: (item: number) => number, valueOf: (item: number) => number,
): [start: Uint32Array, values: Uint32Array] {
  const start = new Uint32Array(keyCount + 1);
  for (let i = 0; i < itemCount; i++) start[keyOf(i) + 1]++;
  for (let k = 0; k < keyCount; k++) start[k + 1] += start[k];
  const cursor = start.slice(0, keyCount);
  const values = new Uint32Array(itemCount);
  for (let i = 0; i < itemCount; i++) values[cursor[keyOf(i)]++] = valueOf(i);
  return [start, values];
}

/** Corners of a cube, its faces, and four directions slightly tilted from each face. */
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z])));
const FACES = [0, 1, 2].flatMap((axis) => [-1, 1].map((sign) => [0, 1, 2].map((k) => (k === axis ? sign : 0))));
const TILTED = FACES.flatMap((face) => {
  const seen = new Map(CORNERS.map((c) => c.map((s, k) => face[k] || 0.2 * s)).map((d) => [d.join(), d]));
  return [...seen.values()];
});
const DIRECTIONS = Float64Array.from([...CORNERS, ...FACES, ...TILTED].flat());
/** A further vertex is added only if it reaches this much further out, as a share of a cell. */
const REACH_GAIN = 0.02;

/** Takes the extreme vertices of every cell, so that whatever the cell rests on is touched first by one of them. */
function pickContacts(shape: BodyShape, cellCount: number, vertexCount: number): [contacts: Uint32Array, sparse: number] {
  const { cell, uvw } = shape.embedding;
  const { rest, restNormal } = shape.surface;
  const [start, vertices] = group(vertexCount, cellCount, (v) => cell[v], (v) => v);
  const { cellSize } = shape.lattice;
  const spacing = cellCount >= LARGE ? LARGE_SPARSE_SPACING : SPARSE_SPACING;
  const taken = new Set<number>(), takenSparse = new Set<number>();
  const sparse: number[] = [], dense: number[] = [];
  const chosen: number[] = [];
  for (let c = 0; c < cellCount; c++) {
    if (start[c] === start[c + 1]) continue;
    chosen.length = 0;
    for (let d = 0; d < DIRECTIONS.length; d += 3) {
      const dx = DIRECTIONS[d], dy = DIRECTIONS[d + 1], dz = DIRECTIONS[d + 2];
      let best = -1;
      let bestReach = -Infinity;
      for (const v of chosen) bestReach = Math.max(bestReach, dx * uvw[v * 3] + dy * uvw[v * 3 + 1] + dz * uvw[v * 3 + 2] + REACH_GAIN);
      for (let i = start[c]; i < start[c + 1]; i++) {
        const v = vertices[i];
        const reach = dx * uvw[v * 3] + dy * uvw[v * 3 + 1] + dz * uvw[v * 3 + 2];
        if (reach > bestReach) {
          bestReach = reach;
          best = v;
        }
      }
      if (best >= 0) chosen.push(best);
    }
    // The tip of a sliver in a nearly empty cell is too light to push other bodies without trembling.
    const solid = shape.lattice.fill[c] >= MIN_FILL;
    for (const v of chosen) {
      if (!claim(taken, v, CONTACT_SPACING * cellSize)) continue;
      (solid && claim(takenSparse, v, spacing * cellSize) ? sparse : dense).push(v);
    }
  }
  return [Uint32Array.from([...sparse, ...dense]), sparse.length];

  function claim(spots: Set<number>, v: number, spacing: number): boolean {
    const o = v * 3;
    const key = spotKey(rest[o], rest[o + 1], rest[o + 2], spacing) * 6 + facing(restNormal[o], restNormal[o + 1], restNormal[o + 2]);
    if (spots.has(key)) return false;
    spots.add(key);
    return true;
  }
}

/** Shares the skin of each cell among its contact points with the same facing. */
function measureContacts({ surface, embedding }: BodyShape, contacts: Uint32Array, cellCount: number): Float64Array {
  const { rest: p, restNormal: n, indices } = surface;
  const area = new Float64Array(6 * cellCount), count = new Uint32Array(6 * cellCount);
  const keyOf = (v: number) => 6 * embedding.cell[v] + facing(n[3 * v], n[3 * v + 1], n[3 * v + 2]);
  for (let t = 0; t < indices.length; t += 3) {
    const a = 3 * indices[t], b = 3 * indices[t + 1], c = 3 * indices[t + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    area[keyOf(indices[t])] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  for (const v of contacts) count[keyOf(v)]++;
  return Float64Array.from(contacts, (v) => area[keyOf(v)] / count[keyOf(v)]);
}

function spotKey(x: number, y: number, z: number, spacing: number): number {
  const i = Math.round(x / spacing) + 4096, j = Math.round(y / spacing) + 4096, k = Math.round(z / spacing) + 4096;
  return (i * 8192 + j) * 8192 + k;
}

function facing(x: number, y: number, z: number): number {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax >= ay && ax >= az) return x > 0 ? 0 : 1;
  if (ay >= az) return y > 0 ? 2 : 3;
  return z > 0 ? 4 : 5;
}
