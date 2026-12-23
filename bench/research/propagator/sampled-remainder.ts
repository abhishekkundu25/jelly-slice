// Usage: node bench/research/propagator/sampled-remainder.ts [mould]
// Can the nonlinear remainder of a sweep be had from a few cells? For random kicks on the clamped jelly, regress n(u) on
// the nonlinear part of the stress of some cells. Then run the method of frozen-remainder.ts (3 evaluations per frame,
// order 3) with n taken from those cells only. The test kicks are the two of `wobble` and four random ones.
import { clamped, restore, sweep, TAU } from "./clamped.ts";
import { addForces } from "./force.ts";
import { Split, weights } from "./frozen-remainder.ts";
import { apply, applyTransposed, cholesky, dot, fromRows, gram, type Matrix, multiply, principal, row, solveCholesky, transpose } from "./linalg.ts";
import { gap, type Kick, random } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const id = (process.argv[2] ?? "pudding") as MouldId;
const RUNS = 150, SAMPLES = 16, SPACING = 11, FRAMES = 60, MODES = 120;
const split = new Split(clamped(id));
const { jelly, size } = split;
const { pool, x, creep } = jelly;
const n = x.length, count = pool.cellVolume.length;

function randomPush(next: () => number, speed: number): Kick {
  const at = 3 * Math.floor((next() * n) / 3);
  const u = [next() - 0.5, 0.7 * (next() - 0.5), next() - 0.5];
  const s = (speed * Math.sqrt(next())) / Math.hypot(...u);
  return { center: [x[at], Math.max(0.3, x[at + 1]), x[at + 2]], radius: 0.35 + 1.3 * next(), velocity: [s * u[0], s * u[1], s * u[2]] };
}

const local = { count: 1, nodes: Uint32Array.from([0, 1, 2, 3, 4, 5, 6, 7]), volume: new Float64Array(1), drag: new Float64Array(1), size: jelly.size };
const corner = new Float64Array(24), before = new Float64Array(24), strain = new Float64Array(6), force = new Float64Array(24);

/** Force of one cell on its corners, in units of a displacement per substep, at the state scale u. */
function cellForce(cell: number, u: Float64Array, scale: number): Float64Array {
  for (let k = 0; k < 8; k++) {
    const node = pool.cells[8 * cell + k];
    for (let i = 0; i < 3; i++) {
      const o = 3 * node + i;
      before[3 * k + i] = x[o] + scale * u[o];
      corner[3 * k + i] = before[3 * k + i] + scale * u[n + o];
    }
  }
  for (let i = 0; i < 6; i++) strain[i] = creep[6 * cell + i] + scale * u[2 * n + 6 * cell + i];
  local.volume[0] = pool.cellVolume[cell];
  local.drag[0] = pool.cellDrag[cell];
  force.fill(0);
  addForces(local, corner, before, strain, jelly.stiffness, jelly.stiffness.bulk, TAU, 0, force);
  return force.map((f) => (f * TAU * TAU) / pool.cellVolume[cell]);
}

/** The nonlinear part of that force: what is left after its value and slope at rest. */
function features(cells: readonly number[], u: Float64Array): Float64Array {
  const out = new Float64Array(24 * cells.length);
  cells.forEach((cell, c) => {
    const here = cellForce(cell, u, 1), rest = cellForce(cell, u, 0), h = 1e-4;
    const plus = cellForce(cell, u, h), minus = cellForce(cell, u, -h);
    for (let i = 0; i < 24; i++) out[24 * c + i] = here[i] - rest[i] - (plus[i] - minus[i]) / (2 * h);
  });
  return out;
}

const next = random(21);
const states: Float64Array[] = [], remainders: Float64Array[] = [];
for (let r = 0; r < RUNS; r++) {
  restore(jelly, [randomPush(next, 10)]);
  for (let s = 0; s < SAMPLES; s++) {
    for (let j = 0; j < (s < 6 ? 3 : SPACING); j++) sweep(jelly, TAU);
    states.push(split.read());
  }
}
for (const u of states) {
  const au = split.linear(u);
  remainders.push(split.full(u).map((value, i) => value - au[i]));
}
const { basis } = principal(remainders.filter((_, i) => i % 2 === 0), MODES);
const targets = fromRows(remainders.map((v) => apply(basis, v)));

const tests: { first: Kick; second: Kick | null }[] = [
  { first: { center: [0, 1.4, 0], radius: 1.6, velocity: [9, 0, 3] }, second: { center: [0, 1.4, 0], radius: 1.6, velocity: [9, 0, 3] } },
];
const other = random(77);
for (let i = 0; i < 4; i++) tests.push({ first: randomPush(other, 10), second: null });

function roll(remainder: (u: Float64Array) => Float64Array): string[] {
  return tests.map(({ first, second }) => {
    restore(jelly, [first]);
    let u: Float64Array = split.read(), truth: Float64Array = u.slice();
    const boost = second ? u.map((value, i) => (i >= n && i < 2 * n ? value : 0)) : null;
    let past: Float64Array[] = [], worst = 0;
    for (let f = 0; f < FRAMES; f++) {
      if (f === 30 && boost) {
        u = u.map((value, i) => value + boost[i]);
        truth = truth.map((value, i) => value + boost[i]);
      }
      for (let j = 0; j < 12; j++) {
        truth = split.full(truth);
        const au = split.linear(u);
        if (j % 4 === 0) past = [remainder(u), ...past].slice(0, 3);
        const w = weights(past.length, 4, j % 4);
        for (let i = 0; i < size; i++) for (let k = 0; k < past.length; k++) au[i] += w[k] * past[k][i];
        u = au;
      }
      const e = gap(u.subarray(0, n), truth.subarray(0, n));
      if (!(e < 5)) return "unstable";
      worst = Math.max(worst, e);
    }
    return worst.toFixed(4);
  });
}

const table: { [name: string]: { [column: string]: string } } = {};
const report = (name: string, held: string, errors: string[]) => {
  table[name] = { "error of n per substep, unseen states": held, "wobble twice": errors[0], ...Object.fromEntries(errors.slice(1).map((e, i) => [`random ${i + 1}`, e])) };
};
const zero = new Float64Array(size);
report("no remainder", "", roll(() => zero));
report("full remainder", "0", roll((u) => {
  const au = split.linear(u);
  return split.full(u).map((value, i) => value - au[i]);
}));
report(`full, cut to ${MODES} modes`, "", roll((u) => {
  const au = split.linear(u);
  return applyTransposed(basis, apply(basis, split.full(u).map((value, i) => value - au[i])));
}));
for (const share of [0.02, 0.05, 0.1]) {
  // Cells spread at random over the jelly, the same way for every share.
  const pick = random(3);
  const order = [...Array(count).keys()].map((cell) => ({ cell, key: pick() })).sort((a, b) => a.key - b.key);
  const cells = order.slice(0, Math.round(share * count)).map(({ cell }) => cell);
  const a = fromRows(states.map((u) => features(cells, u)));
  const train = Math.floor((states.length * 5) / 6);
  let map: Matrix | null = null, best = Infinity;
  for (const ridge of [1e-9, 1e-8, 1e-7, 1e-6, 1e-5]) {
    // Ridge regression in its dual form, since there may be more features than states.
    const known: Matrix = { rows: train, cols: a.cols, data: a.data.subarray(0, train * a.cols) };
    const g = gram(known);
    let trace = 0;
    for (let i = 0; i < train; i++) trace += g.data[i * train + i] / train;
    for (let i = 0; i < train; i++) g.data[i * train + i] += ridge * trace * 1e3;
    const l = cholesky(g);
    const right = transpose({ rows: train, cols: targets.cols, data: targets.data.subarray(0, train * targets.cols) });
    for (let i = 0; i < right.rows; i++) solveCholesky(l, row(right, i) as Float64Array);
    const w = multiply(right, known);
    const errors: number[] = [];
    for (let i = train; i < states.length; i++) {
      const guess = applyTransposed(basis, Float64Array.from({ length: w.rows }, (_, k) => dot(row(w, k), row(a, i))));
      errors.push(gap(guess.subarray(0, n), remainders[i].subarray(0, n)));
    }
    const middle = errors.sort((p, q) => p - q)[errors.length >> 1];
    if (middle < best) [best, map] = [middle, w];
  }
  const w = map!;
  report(`${cells.length} cells (${100 * share}%)`, best.toExponential(1), roll((u) => applyTransposed(basis, apply(w, features(cells, u)))));
}
console.log(`${id}, foot nailed down: largest node error with the remainder taken from a few cells`);
console.table(table);
