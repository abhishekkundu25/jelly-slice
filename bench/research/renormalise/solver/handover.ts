import type { Pool } from "../../../reference/physics/pool.ts";
import { inheritedOf, type Body, type Inherited } from "./body.ts";

/**
 * Moves the state of a body to the same body on other cells: from wide cells to the fine ones they were made of, or
 * back. Fills place and velocity of `to`, and returns its creep strain. Null if the two are not related like that.
 */
export function carryOver(pool: Pool, from: Body, to: Body): { creep: Float64Array } | null {
  const wide = inheritedOf.get(from.shape), narrow = inheritedOf.get(to.shape);
  if (wide && (wide.shape === to.shape || (narrow?.factor === 1 && narrow.shape === wide.shape))) return refine(pool, from, wide, to);
  if (narrow && (narrow.shape === from.shape || (wide?.factor === 1 && wide.shape === narrow.shape))) return thicken(pool, from, to, narrow);
  return null;
}

/**
 * Every fine node goes where the wide cell around it carries it. A line in a fine cell is then the same line as in the
 * wide cell, so the skin does not move at all.
 */
function refine({ x, v, creep }: Pool, from: Body, { nodes, fine }: Inherited, to: Body): { creep: Float64Array } {
  const { cells } = from.shape.lattice;
  for (const [source, target] of [[x, to.position], [v, to.velocity]] as const) {
    for (let node = 0; node < to.nodeCount; node++) for (let k = 0; k < 3; k++) {
      let sum = 0;
      for (let c = 0; c < 8; c++) sum += nodes.weights[8 * node + c] * source[3 * (from.firstNode + cells[8 * nodes.cell[node] + c]) + k];
      target[3 * node + k] = sum;
    }
  }
  const out = new Float64Array(6 * to.cellCount);
  fine.wide.forEach((cell, i) => out.set(creep.subarray(6 * (from.firstCell + cell), 6 * (from.firstCell + cell) + 6), 6 * i));
  return { creep: out };
}

/** Steps of the least squares below. More make light corners swing out to follow the last details. */
const ROUNDS = 8;

/**
 * The wide lattice cannot follow every detail. It gets the shape and the motion that miss the fine ones by the least
 * squares over the mass, which keeps the momentum. The search starts from a guess that is right for every even strain.
 */
function thicken({ x, v, creep }: Pool, from: Body, to: Body, { nodes, fine }: Inherited): { creep: Float64Array } {
  const { lattice } = to.shape, small = from.shape.lattice, mass = from.nodeMass;
  const count = 3 * to.nodeCount;
  const spread = (node: number, field: ArrayLike<number>, k: number) => {
    let sum = 0;
    for (let c = 0; c < 8; c++) sum += nodes.weights[8 * node + c] * field[3 * lattice.cells[8 * nodes.cell[node] + c] + k];
    return sum;
  };
  const gather = (value: (node: number, k: number) => number) => {
    const out = new Float64Array(count);
    for (let node = 0; node < from.nodeCount; node++) for (let k = 0; k < 3; k++) {
      const share = mass[node] * value(node, k);
      for (let c = 0; c < 8; c++) out[3 * lattice.cells[8 * nodes.cell[node] + c] + k] += nodes.weights[8 * node + c] * share;
    }
    return out;
  };
  for (const [source, target] of [[x, to.position], [v, to.velocity]] as const) {
    const base = 3 * from.firstNode;
    const guess = guessFrom(source.subarray(base, base + 3 * from.nodeCount), from, to, fine.wide);
    // Conjugate gradients, with the mass of each corner to even them out.
    const rest = gather((node, k) => source[base + 3 * node + k] - spread(node, guess, k));
    const even = rest.map((r, i) => r / to.nodeMass[Math.floor(i / 3)]);
    const way = even.slice();
    let size = dot(rest, even);
    const enough = 1e-12 * size;
    for (let round = 0; round < ROUNDS && size > enough; round++) {
      const answer = gather((node, k) => spread(node, way, k));
      const step = size / dot(way, answer);
      for (let i = 0; i < count; i++) (guess[i] += step * way[i]), (rest[i] -= step * answer[i]);
      for (let i = 0; i < count; i++) even[i] = rest[i] / to.nodeMass[Math.floor(i / 3)];
      const next = dot(rest, even), keep = next / size;
      for (let i = 0; i < count; i++) way[i] = even[i] + keep * way[i];
      size = next;
    }
    target.set(guess);
  }
  const out = new Float64Array(6 * to.cellCount), volume = new Float64Array(to.cellCount);
  for (let i = 0; i < small.fill.length; i++) {
    const cell = fine.wide[i];
    volume[cell] += fine.volume[i];
    for (let k = 0; k < 6; k++) out[6 * cell + k] += fine.volume[i] * creep[6 * (from.firstCell + i) + k];
  }
  return { creep: out.map((sum, i) => sum / volume[Math.floor(i / 6)]) };
}

/** Each corner goes where the fine cells in the cells around it would carry it if they went on evenly. */
function guessFrom(field: Float64Array, from: Body, to: Body, wideOf: Uint32Array): Float64Array {
  const { cells, nodeRest, cellSize } = from.shape.lattice, { cells: corners, nodeRest: target } = to.shape.lattice;
  const out = new Float64Array(target.length), total = new Float64Array(to.nodeCount);
  const mean = [0, 0, 0], slope = new Float64Array(9);
  for (let i = 0; i < from.cellCount; i++) {
    mean.fill(0);
    slope.fill(0);
    for (let c = 0; c < 8; c++) for (let k = 0; k < 3; k++) {
      const value = field[3 * cells[8 * i + c] + k];
      mean[k] += value / 8;
      for (let a = 0; a < 3; a++) slope[3 * k + a] += (((c >> a) & 1 ? 1 : -1) * value) / (4 * cellSize);
    }
    const first = 3 * cells[8 * i];
    for (let c = 0; c < 8; c++) {
      const node = corners[8 * wideOf[i] + c];
      const away = [0, 1, 2].map((a) => target[3 * node + a] - nodeRest[first + a] - cellSize / 2);
      const near = (from.cellVolume[i] * cellSize ** 4) / (away[0] ** 2 + away[1] ** 2 + away[2] ** 2) ** 2;
      total[node] += near;
      for (let k = 0; k < 3; k++) out[3 * node + k] += near * (mean[k] + slope[3 * k] * away[0] + slope[3 * k + 1] * away[1] + slope[3 * k + 2] * away[2]);
    }
  }
  return out.map((sum, i) => sum / total[Math.floor(i / 3)]);
}

function dot(a: Float64Array, b: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
