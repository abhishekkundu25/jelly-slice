import type { BodyShape, Vec3 } from "../core/types.ts";
import { Body } from "../physics/body.ts";
import type { Stiffness } from "../physics/material.ts";
import { cornerWeights } from "../physics/pool.ts";
import { schedule, type Job, type Schedule } from "./schedule.ts";

export const SUBSTEP = 1 / 720;
/**
 * A workgroup steps one jelly with a team of threads for its cells and one for its contacts and gravity. A team is
 * as wide as a subgroup on Apple GPUs, so that each runs its own instructions.
 */
export const CELL_LANES = 32, CONTACT_LANES = 32, STARTS = 2;
/** Words per entry of the tables below. The shader reads them in this layout. */
export const CELL_WORDS = 20, GROUP_WORDS = 20, CONTACT_WORDS = 8, STANCE_WORDS = 4;

/** An entry in use holds this bit. Above it are the periods until its first turn, below it the place of a cell or node. */
export const USED = 0x8000, STAGE_SHIFT = 16;
/** Most contact points in a group. */
export const MOST_POINTS = 4;

const EMPTY_DRAG = 0.01;

/** Everything about a kind of jelly that all of its copies share. */
export interface Plan {
  readonly body: Body;
  /** From the shortest schedule to the longest. The last one tests all contact points. */
  readonly stances: readonly Stance[];
  /**
   * Where the GPU keeps the state of each cell and of each contact point: in the order in which a schedule comes to
   * them, so that threads side by side read memory side by side.
   */
  readonly cellPlaces: Uint32Array;
  readonly pointPlaces: Uint32Array;
  /** Positions are stored in units of four cells, in which the deformation gradient is a plain sum of corners. */
  readonly scale: number;
}

/** A schedule that tests only some contact points. Most of them are nowhere near the table at any one time. */
export interface Stance {
  /** For each contact point whether it is tested. */
  readonly tests: Uint8Array;
  readonly groups: readonly Group[];
  /** One job per cell, in the order of the cells, and then one per group. */
  readonly jobs: readonly Job[];
  readonly schedule: Schedule;
}

/** Contact points in one cell, in the order of the reference and with no other tested point between them. */
interface Group {
  readonly cell: number;
  readonly sparse: boolean;
  readonly points: number[];
}

const DOWN: Vec3 = [0, -1, 0];
/** How far above the lowest point a stance tests, in units. The least is what jelly at rest needs. */
const DEPTHS = [0.07, 0.1, 0.18, 0.3];
/** Jelly that fell over is not as flat below, and rolls. */
const LYING_DEPTHS = [0.3, 0.45];

/**
 * `lying` has further directions of the shape that may point down once it has fallen over. With `testsAll` there
 * is only the stance that tests every contact point.
 */
export function createPlan(shape: BodyShape, { lying = [], testsAll = false }: { lying?: readonly Vec3[]; testsAll?: boolean } = {}): Plan {
  const body = new Body(0, shape);
  if (body.contacts.length > MOST_CONTACTS) throw new Error("Too many contact points");
  const { rest } = shape.surface;
  const near = (down: Vec3, depth: number) => {
    const reach = Float64Array.from(body.contacts, (v) => down[0] * rest[3 * v] + down[1] * rest[3 * v + 1] + down[2] * rest[3 * v + 2]);
    const furthest = reach.reduce((a, b) => Math.max(a, b));
    return Uint8Array.from(reach, (r) => +(r >= furthest - depth));
  };
  const none = new Uint8Array(body.contacts.length), all = none.slice().fill(1);
  const wanted = testsAll ? [all] : [none, ...DEPTHS.map((d) => near(DOWN, d)), ...lying.flatMap((down) => LYING_DEPTHS.map((d) => near(down, d))), all];
  const stances = wanted.map((tests) => createStance(body, tests));
  const full = stances.at(-1)!;
  // Testing less is only worth it if it takes less time.
  const useful = stances.filter((stance) => stance === full || ticksOf(stance) < ticksOf(full));
  if (useful.length > MOST_STANCES) throw new Error("Too many stances");
  useful.sort((a, b) => ticksOf(a) - ticksOf(b));
  return { body, stances: useful, ...placesOf(body, useful), scale: 1 / (4 * shape.lattice.cellSize) };
}

/** The stances come first that jelly on the table is in most of the time. The very first one is for jelly in the air. */
function placesOf(body: Body, stances: readonly Stance[]) {
  const cells = new Set<number>(), points = new Set<number>();
  for (const { groups, jobs, schedule: { period, tick, lane } } of [...stances.slice(1), stances[0]]) {
    const turn = (job: number) => (tick[job] % period) * CELL_LANES + lane[job];
    for (const job of Array.from(jobs.keys()).sort((a, b) => turn(a) - turn(b))) {
      if (job < body.cellCount) cells.add(job);
      else for (const point of groups[job - body.cellCount].points) points.add(point);
    }
  }
  const placesIn = (order: Set<number>) => {
    const places = new Uint32Array(order.size);
    Array.from(order).forEach((thing, place) => (places[thing] = place));
    return places;
  };
  return { cellPlaces: placesIn(cells), pointPlaces: placesIn(points) };
}

/** Bits of a word in the contact table say which stances test a point. */
const MOST_STANCES = 32;
const MOST_CONTACTS = 0xffff;

const ticksOf = ({ schedule: { period, span } }: Stance) => 11 * period + span;

function createStance(body: Body, tests: Uint8Array): Stance {
  const { lattice: { cells }, embedding } = body.shape;
  const groups: Group[] = [];
  body.contacts.forEach((vertex, i) => {
    if (!tests[i]) return;
    const cell = embedding.cell[vertex], sparse = i < body.sparseContacts;
    const group = groups.at(-1);
    if (group && group.cell === cell && group.sparse === sparse && group.points.length < MOST_POINTS) group.points.push(i);
    else groups.push({ cell, sparse, points: [i] });
  });
  const nodesOf = (cell: number) => cells.subarray(8 * cell, 8 * cell + 8);
  const jobs = [
    ...Array.from({ length: body.cellCount }, (_, cell) => ({ nodes: nodesOf(cell), isContact: false })),
    ...groups.map(({ cell }) => ({ nodes: nodesOf(cell), isContact: true })),
  ];
  return { tests, groups, jobs, schedule: schedule(jobs, body.nodeCount, CELL_LANES, CONTACT_LANES, STARTS * CONTACT_LANES) };
}

/** What every thread does at every tick, for all stances, and where each stance begins. Holds the material. */
export function turnTables(plan: Plan, stiffness: Stiffness): { turns: Uint32Array<ArrayBuffer>; stances: Uint32Array<ArrayBuffer> } {
  const tables = plan.stances.map((stance) => [cellTable(plan, stance, stiffness), groupTable(plan, stance)]);
  const turns = new Uint32Array(tables.flat().reduce((sum, table) => sum + table.length, 0));
  const stances = new Uint32Array(STANCE_WORDS * tables.length);
  let at = 0;
  tables.forEach(([cells, groups], i) => {
    const { period, span } = plan.stances[i].schedule;
    stances.set([period, span, at / 4, (at + cells.length) / 4], STANCE_WORDS * i);
    turns.set(cells, at);
    turns.set(groups, at + cells.length);
    at += cells.length + groups.length;
  });
  return { turns, stances };
}

/** What each thread of the first team does at each tick. */
function cellTable({ body, cellPlaces, scale }: Plan, { jobs, schedule: { period, tick, lane } }: Stance, { shear, bulk, viscosity, slow }: Stiffness): Uint32Array {
  const u = new Uint32Array(CELL_WORDS * period * CELL_LANES), f = new Float32Array(u.buffer);
  for (let cell = 0; cell < body.cellCount; cell++) {
    const at = CELL_WORDS * ((tick[cell] % period) * CELL_LANES + lane[cell]);
    const { nodes } = jobs[cell];
    u[at] = cellPlaces[cell] | USED | (Math.floor(tick[cell] / period) << STAGE_SHIFT);
    const w = Array.from(nodes, (node) => 1 / body.nodeMass[node]);
    for (let k = 0; k < 8; k++) f[at + 8 + (k >> 1) + 4 * (k & 1)] = w[k];
    for (let k = 0; k < 4; k++) u[at + 4 + k] = nodes[2 * k] | (nodes[2 * k + 1] << 16);

    // The constants of the implicit step of `solveCells`, with lengths in units of four cells.
    const load = SUBSTEP ** 2 * body.cellVolume[cell] * scale ** 2;
    const viscous = (2 * viscosity) / SUBSTEP + ((2 * shear) / SUBSTEP) * EMPTY_DRAG * (1 - Math.min(1, body.shape.lattice.fill[cell])) ** 4;
    const mobility = Math.max(w.reduce((a, b) => a + b), 4.5 * Math.max(...w));
    const den = 1 + load * mobility * (2 * shear + viscous + 2 * slow);
    f[at + 1] = viscous;
    f[at + 2] = -load / den;
    f[at + 3] = (load * mobility * bulk) / den;
    f[at + 16] = 4 * load;
    f[at + 17] = 4 * load * mobility * (shear + viscous);
  }
  return u;
}

/** What each thread of the second team does at each tick: a group of contact points, and the start of nodes. */
function groupTable({ body, pointPlaces }: Plan, { groups, jobs, schedule: { period, tick, lane, startTick, startLane } }: Stance): Uint32Array {
  const u = new Uint32Array(GROUP_WORDS * period * CONTACT_LANES), f = new Float32Array(u.buffer);
  groups.forEach(({ points }, g) => {
    const job = body.cellCount + g;
    const { nodes } = jobs[job];
    const at = GROUP_WORDS * ((tick[job] % period) * CONTACT_LANES + lane[job]);
    u[at] = points.length | (Math.floor(tick[job] / period) << STAGE_SHIFT);
    for (let k = 0; k < 4; k++) u[at + 4 + k] = nodes[2 * k] | (nodes[2 * k + 1] << 16);
    f.set(Array.from(nodes, (node) => 1 / body.nodeMass[node]), at + 8);
    u.set(points.map((point) => pointPlaces[point]), at + 16);
  });
  startTick.forEach((t, node) => {
    const lane = startLane[node];
    const at = GROUP_WORDS * ((t % period) * CONTACT_LANES + (lane % CONTACT_LANES)) + 1 + Math.floor(lane / CONTACT_LANES);
    u[at] = node | USED | (Math.floor(t / period) << STAGE_SHIFT);
  });
  return u;
}

/**
 * For each contact point, in the order of `pointPlaces`: its place in its cell, its height at rest, the inverse of its mobility, its area with
 * and without that, and the stances that test it.
 */
export function contactTable({ body, pointPlaces, scale, stances }: Plan): Float32Array<ArrayBuffer> {
  const { lattice, embedding } = body.shape;
  const f = new Float32Array(CONTACT_WORDS * body.contacts.length), u = new Uint32Array(f.buffer);
  const weight = new Float64Array(8);
  body.contacts.forEach((vertex, i) => {
    const at = CONTACT_WORDS * pointPlaces[i];
    const nodes = lattice.cells.subarray(8 * embedding.cell[vertex], 8 * embedding.cell[vertex] + 8);
    cornerWeights(embedding.uvw, 3 * vertex, weight, 0);
    let mobility = 0, height = 0;
    nodes.forEach((node, k) => {
      mobility += weight[k] ** 2 / body.nodeMass[node];
      height += weight[k] * lattice.nodeRest[3 * node + 1];
    });
    for (let k = 0; k < 3; k++) f[at + k] = embedding.uvw[3 * vertex + k];
    f[at + 3] = height * scale;
    f[at + 4] = 1 / mobility;
    f[at + 5] = body.contactArea[i] * mobility;
    f[at + 6] = body.contactArea[i];
    u[at + 7] = stances.reduce((bits, { tests }, s) => bits | (tests[i] << s), 0);
  });
  return f;
}

/** The contact points cell by cell, for work that needs all of them. */
export interface Patches {
  readonly count: number;
  /**
   * Eight words for each cell with contact points: its nodes, where its points begin in `points` and how many there
   * are, and the height at rest of the lowest one. After all cells the points.
   */
  readonly table: Uint32Array<ArrayBuffer>;
  /**
   * Largest sum of the sizes of the weights of a point. It is 1 inside a cell, and a little more for points that
   * stick out. A point is no further from the middle of what its nodes span than half the span times this.
   */
  readonly spread: number;
}

export function patchesOf({ body, pointPlaces, scale }: Plan): Patches {
  const { lattice: { cells, nodeRest }, embedding } = body.shape;
  const byCell = new Map<number, number[]>();
  body.contacts.forEach((vertex, i) => {
    const cell = embedding.cell[vertex], own = byCell.get(cell);
    if (own) own.push(i);
    else byCell.set(cell, [i]);
  });
  const weight = new Float64Array(8);
  const words: number[] = [], points: number[] = [], heights: number[] = [];
  let spread = 1;
  for (const [cell, own] of byCell) {
    const nodes = cells.subarray(8 * cell, 8 * cell + 8);
    let lowest = Infinity;
    for (const i of own) {
      cornerWeights(embedding.uvw, 3 * body.contacts[i], weight, 0);
      spread = Math.max(spread, weight.reduce((sum, w) => sum + Math.abs(w), 0));
      lowest = Math.min(lowest, weight.reduce((sum, w, k) => sum + w * nodeRest[3 * nodes[k] + 1], 0));
    }
    for (let k = 0; k < 4; k++) words.push(nodes[2 * k] | (nodes[2 * k + 1] << 16));
    words.push(points.length, own.length, 0, 0);
    heights.push(lowest * scale);
    points.push(...own.map((i) => pointPlaces[i]));
  }
  // The shader reads four words at a time.
  while (points.length % 4) points.push(0);
  const table = Uint32Array.from([...words, ...points]);
  const floats = new Float32Array(table.buffer);
  heights.forEach((height, p) => (floats[8 * p + 6] = height));
  return { count: byCell.size, table, spread };
}

/** Each node at rest. */
export function restTable({ body, scale }: Plan): Float32Array<ArrayBuffer> {
  const { nodeRest } = body.shape.lattice;
  return Float32Array.from({ length: 4 * body.nodeCount }, (_, i) => (i % 4 < 3 ? scale * nodeRest[3 * (i >> 2) + (i % 4)] : 0));
}
