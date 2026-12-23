// Usage: node bench/research/arithmetic/check.ts
// 1. The counted form of the reference gives the same bits as `solveCells`, so its operation count is that of the source.
// 2. In double precision, one sweep of each exact kernel agrees with the reference to rounding, on random jelly.
import { solveCells } from "../../reference/physics/elasticity.ts";
import { DEFAULT_MATERIAL, stiffnessOf } from "../../reference/physics/material.ts";
import { Pool } from "../../reference/physics/pool.ts";
import { Body } from "../../reference/physics/body.ts";
import { mould } from "../../scenarios.ts";
import { flops, instructions, program } from "./graph.ts";
import { type Kernel, leanKernel, shaderKernel } from "./kernel.ts";
import { lean, PARTS } from "./lean.ts";
import { reference } from "./sources.ts";
import { fieldOf, ideal } from "./world.ts";

const DT = 1 / 720;
const stiffness = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };
stiffnessOf(DEFAULT_MATERIAL, stiffness);
const body = new Body(0, mould("pudding"));
const nodeRest = ideal(body);
const h = body.shape.lattice.cellSize, scale = 1 / (4 * h);

let seed = 1;
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 2 ** 32 - 0.5; };

/** A pool with nodes off their place by up to `far` cells, that moved by a tenth of that in this substep. */
function disturbed(far: number): Pool {
  const pool = new Pool();
  pool.rebuild([body], new Set([body]));
  for (let i = 0; i < pool.x.length; i++) {
    pool.prev[i] = nodeRest[i] + far * h * random();
    pool.x[i] = pool.prev[i] + 0.1 * far * h * random();
  }
  for (let i = 0; i < pool.creep.length; i++) pool.creep[i] = 0.2 * far * random();
  return pool;
}

const source = program(reference, { share: false, fuse: false });
const names = [..."01234567"].flatMap((k) => ["x", "y", "z"].flatMap((a) => [`x${k}${a}`, `p${k}${a}`]));
const once = new Function("v", `let { ${[...names, ...[..."01234567"].map((k) => `w${k}`), ..."012345".split("").map((k) => `c${k}`), "shear", "bulk", "g", "dt", "volume", "delayed", "follow", "evenViscous", "dragged", "drag"].join(", ")} } = v;
${source.js("f64")}
return { ${source.writes.join(", ")} };`) as (v: Record<string, number>) => Record<string, number>;

let different = 0, compared = 0;
for (const far of [0.01, 0.3, 1.2]) {
  const pool = disturbed(far), theirs = disturbed(0);
  for (const name of ["x", "prev", "creep"] as const) theirs[name].set(pool[name]);
  solveCells(theirs, 0, body.cellCount, h, stiffness, DT);
  for (let c = 0; c < body.cellCount; c++) {
    const v: Record<string, number> = {
      shear: stiffness.shear, bulk: stiffness.bulk, g: 1 / (4 * h), dt: DT, volume: pool.cellVolume[c], drag: pool.cellDrag[c],
      delayed: 2 * stiffness.slow, follow: DT / 0.1, evenViscous: (2 * stiffness.viscosity) / DT, dragged: (2 * stiffness.shear) / DT,
    };
    const n = pool.cells.subarray(8 * c, 8 * c + 8);
    n.forEach((node, k) => {
      v[`w${k}`] = pool.invMass[node];
      ["x", "y", "z"].forEach((a, i) => { v[`x${k}${a}`] = pool.x[3 * node + i]; v[`p${k}${a}`] = pool.prev[3 * node + i]; });
    });
    for (let k = 0; k < 6; k++) v[`c${k}`] = pool.creep[6 * c + k];
    const out = once(v);
    n.forEach((node, k) => ["x", "y", "z"].forEach((a, i) => (pool.x[3 * node + i] = out[`x${k}${a}`])));
    for (let k = 0; k < 6; k++) pool.creep[6 * c + k] = out[`c${k}`];
  }
  for (const name of ["x", "creep"] as const) pool[name].forEach((a, i) => { compared++; if (!Object.is(a, theirs[name][i])) different++; });
}
console.log(`Counted reference: ${different} of ${compared} numbers differ from solveCells.`);
console.log(source.counts, "in total", flops(source.counts));

/** Largest difference after one sweep, relative to the largest change that the sweep makes. */
function sweepError(kernel: Kernel, far: number): string {
  const pool = disturbed(far);
  const before = pool.x.slice();
  const field = fieldOf(kernel, "f64", pool, [body], stiffness);
  const { place, shift, state } = field, unit = kernel.shiftUnit;
  pool.prev.forEach((p, i) => { place[i] = (p - nodeRest[i]) * scale; shift[i] = (pool.x[i] - p) * scale * unit; });
  kernel.sweep(field, 0, body.cellCount, 0);
  solveCells(pool, 0, body.cellCount, h, stiffness, DT);
  let worst = 0, most = 0, creep = 0;
  pool.x.forEach((x, i) => {
    worst = Math.max(worst, Math.abs(x - nodeRest[i] - (place[i] + shift[i] / unit) / scale));
    most = Math.max(most, Math.abs(x - before[i]));
  });
  for (let c = 0; c < body.cellCount; c++) {
    for (let k = 0; k < 6; k++) creep = Math.max(creep, Math.abs((state[c * kernel.stateCount + k] - (k < 3 ? 1 : 0)) / 2 - pool.creep[6 * c + k]));
  }
  return `${(worst / most).toExponential(1)}, creep ${creep.toExponential(1)}`;
}
const table = [shaderKernel("shader", "f64"), leanKernel("lean", lean(), "f64"), leanKernel("lean, volume from the gradient", lean({ volume: "gradient" }), "f64"), leanKernel("lean, parts in 16 bits", lean({ halves: PARTS }), "f64")].map((kernel) => {
  const { counts } = kernel.cost(0);
  return { kernel: kernel.name, ...counts, instructions: instructions(counts), "error at 0.01": sweepError(kernel, 0.01), "at 0.3": sweepError(kernel, 0.3), "at 0.8": sweepError(kernel, 0.8), "at 3, inside out": sweepError(kernel, 3) };
});
console.table(table);
