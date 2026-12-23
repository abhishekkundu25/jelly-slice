// Usage: node bench/research/propagator/own-equation.ts
// Which differential equation does the reference solve? With the foot nailed down, compare its run with
//   plain:  the reference's own code at finer steps, which converges to the material as written down, and
//   own:    x'' = a(x + tau v, x), integrated finely. The reference reads x(t+tau) - 2 x(t) + x(t-tau) = tau² a(x + d, x)
//           with d = x(t) - x(t-tau) = tau v - tau²/2 x'' + ..., so up to second order in tau times frequency it solves
//           this equation: every stress is evaluated where the jelly will be 1/720 s later.
//   "without look-ahead" replaces x + tau v by x. That is the material as written down.
import { clamped, GRAVITY, restore, sweep, TAU } from "./clamped.ts";
import { addForces, cellsOf, CREEP_TIME } from "./force.ts";
import { FRAME, gap, type Kick } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const FRAMES = 60;
const FINE = 24;

const table: Record<string, Record<string, string>> = {};
for (const id of ["pudding", "dome"] as MouldId[]) {
  const jelly = clamped(id);
  const { pool, stiffness } = jelly;
  const { x, invMass } = pool;
  const cells = cellsOf(pool, jelly.size);
  for (const speed of [1, 9]) {
    const k: Kick = { center: [0, 1.4, 0], radius: 1.6, velocity: [speed, 0, speed / 3] };
    const play = (frame: () => void) => {
      restore(jelly, [k]);
      return Array.from({ length: FRAMES }, () => {
        frame();
        return x.slice();
      });
    };
    const swept = (count: number) => play(() => {
      for (let i = 0; i < count; i++) sweep(jelly, FRAME / count);
    });
    const truth = swept(12);
    const error = (track: Float64Array[]) => Math.max(...track.map((p, f) => gap(p, truth[f]))).toFixed(4);

    const y = new Float64Array(x.length), force = new Float64Array(x.length);
    const own = (ahead: number, count = FINE) => play(() => {
      const h = TAU / count;
      const { v } = pool;
      for (let i = 0; i < 12 * count; i++) {
        for (let o = 0; o < x.length; o++) y[o] = x[o] + ahead * v[o];
        force.fill(0);
        // With no look-ahead the viscous term still needs a difference in time to work with.
        if (ahead > 0) addForces(cells, y, x, pool.creep, stiffness, stiffness.bulk, ahead, h / CREEP_TIME, force);
        else {
          for (let o = 0; o < x.length; o++) y[o] = x[o] - h * v[o];
          addForces(cells, x, y, pool.creep, stiffness, stiffness.bulk, h, h / CREEP_TIME, force);
        }
        for (let o = 0; o < x.length; o++) {
          const w = invMass[(o / 3) | 0];
          if (w === 0) continue;
          v[o] += h * (force[o] * w - (o % 3 === 1 ? GRAVITY : 0));
          x[o] += h * v[o];
        }
      }
    });
    table[`${id}, kick ${speed}`] = {
      "largest motion": Math.max(...truth.map((p) => gap(p, jelly.x))).toFixed(4),
      "plain, 24 per frame": error(swept(24)), "plain, 96": error(swept(96)),
      "own equation": error(own(TAU)), "the same, twice as fine": error(own(TAU, 2 * FINE)), "without look-ahead": error(own(0)),
    };
  }
}
console.table(table);
