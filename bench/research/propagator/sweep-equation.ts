// Usage: node bench/research/propagator/sweep-equation.ts
// The sweep is part of the equation. One reference substep from (x, v) gives v' = v + tau alpha(x, v), which defines an
// acceleration field alpha that contains the material, the look-ahead and the filter made by one sweep in its order.
//   fine:    x'' = alpha(x, v) integrated with steps of tau / 8. It should fall on the reference if this is its equation.
//   leap k:  one evaluation of alpha per step of k tau (projective integration without inner steps).
//   a+b:     a reference substeps, then one leap over b substeps along the last acceleration (Gear and Kevrekidis 2003).
//            Order 2 lets the acceleration go on changing as it did between the last two substeps.
import { type Clamped, clamped, restore, sweep, TAU } from "./clamped.ts";
import { gap, type Kick } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const FRAMES = 60;

/** alpha at the current state, leaving the state as it was except for the creep strain, which moves on by `share` tau. */
function accelerate(jelly: Clamped, share: number, out: Float64Array, keep: { x: Float64Array; v: Float64Array; creep: Float64Array }): void {
  const { x, v, creep } = jelly.pool;
  keep.x.set(x);
  keep.v.set(v);
  keep.creep.set(creep);
  sweep(jelly, TAU);
  for (let o = 0; o < x.length; o++) out[o] = (v[o] - keep.v[o]) / TAU;
  x.set(keep.x);
  v.set(keep.v);
  for (let i = 0; i < creep.length; i++) creep[i] = keep.creep[i] + share * (creep[i] - keep.creep[i]);
}

const table: Record<string, Record<string, string>> = {};
for (const id of ["pudding", "dome"] as MouldId[]) {
  const jelly = clamped(id);
  const { x, v, creep } = jelly.pool;
  const keep = { x: x.slice(), v: v.slice(), creep: creep.slice() };
  const a = new Float64Array(x.length);
  for (const speed of [1, 9]) {
    const k: Kick = { center: [0, 1.4, 0], radius: 1.6, velocity: [speed, 0, speed / 3] };
    const play = (frame: () => void) => {
      restore(jelly, [k]);
      return Array.from({ length: FRAMES }, () => {
        frame();
        return x.slice();
      });
    };
    const truth = play(() => { for (let i = 0; i < 12; i++) sweep(jelly, TAU); });
    const error = (track: Float64Array[]) => {
      const worst = Math.max(...track.map((p, f) => (p.every(Number.isFinite) ? gap(p, truth[f]) : Infinity)));
      return worst < 10 ? worst.toFixed(4) : "unstable";
    };
    const step = (share: number) => {
      accelerate(jelly, share, a, keep);
      for (let o = 0; o < x.length; o++) {
        v[o] += share * TAU * a[o];
        x[o] += share * TAU * v[o];
      }
    };
    const every = (count: number) => play(() => { for (let i = 0; i < count; i++) step(12 / count); });
    /** With `order` 2 the acceleration is not held during the leap but continues its last change. */
    const before = new Float64Array(x.length);
    const leaping = (inner: number, leap: number, order = 1) => {
      before.fill(0);
      return play(() => {
        for (let i = 0; i < 12; i += inner + leap) {
          for (let j = 0; j < inner; j++) {
            if (j === inner - 1) for (let o = 0; o < x.length; o++) before[o] = a[o];
            keep.v.set(v);
            keep.creep.set(creep);
            sweep(jelly, TAU);
            for (let o = 0; o < x.length; o++) a[o] = v[o] - keep.v[o];
          }
          for (let o = 0; o < x.length; o++) {
            let change = a[o];
            const trend = order === 2 ? a[o] - before[o] : 0;
            for (let j = 0; j < leap; j++) {
              change += trend;
              v[o] += change;
              x[o] += TAU * v[o];
            }
          }
          for (let m = 0; m < creep.length; m++) creep[m] += leap * (creep[m] - keep.creep[m]);
        }
      });
    };
    table[`${id}, kick ${speed}`] = {
      "fine (96 per frame)": error(every(96)), "finer (192)": error(every(192)),
      "leap 1.5": error(every(8)), "leap 2": error(every(6)),
...Object.fromEntries([[1, 1, 1], [2, 1, 1], [3, 1, 1], [2, 1, 2], [3, 1, 2], [2, 2, 2], [4, 2, 2]].map(
        ([inner, leap, order]) => [`${inner}+${leap}, order ${order}`, error(leaping(inner, leap, order))],
      )),
    };
  }
}
console.log("Largest node error against the reference");
console.table(table);
