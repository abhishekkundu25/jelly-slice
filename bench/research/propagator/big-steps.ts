// Usage: node bench/research/propagator/big-steps.ts
// Fewer sweeps per frame. One reference sweep measures the acceleration alpha(x, v), the bulk filter makes it safe to use
// for k substeps at once. Foot nailed down.
import { BulkFilter } from "./bulk-filter.ts";
import { clamped, restore, sweep, TAU } from "./clamped.ts";
import { cellsOf } from "./force.ts";
import { gap, type Kick } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const FRAMES = 60;
const table: Record<string, Record<string, string>> = {};
for (const id of ["pudding", "dome"] as MouldId[]) {
  const jelly = clamped(id);
  const { x, v, creep, invMass } = jelly.pool;
  const cells = cellsOf(jelly.pool, jelly.size);
  const at = x.slice(), rate = v.slice(), strain = creep.slice(), a = new Float64Array(x.length);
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
    const line: Record<string, string> = { "largest motion": Math.max(...truth.map((p) => gap(p, jelly.x))).toFixed(4) };
    for (const [leap, c, theta, follow] of [[2, 0.5, 0.5, 1], [3, 0.5, 0.5, 1], [3, 1, 0.5, 1], [3, 1, 1, 1], [3, 1, 0.5, 0], [4, 1, 0.5, 1], [4, 1, 1, 1], [6, 1, 0.5, 1]] as const) {
      const filter = new BulkFilter(cells, jelly.x, invMass, jelly.stiffness.bulk, theta * TAU ** 2, (theta + c * leap * leap) * TAU ** 2);
      const track = play(() => {
        for (let i = 0; i < 12; i += leap) {
          if (i === 0) a.fill(0);
          at.set(x);
          strain.set(creep);
          // The reference sees the mean velocity of the last substep, which is later than that of the last leap.
          for (let o = 0; o < x.length; o++) {
            rate[o] = v[o];
            v[o] += ((leap - 1) / 2) * TAU * a[o];
          }
          const seen = v.slice();
          sweep(jelly, TAU);
          for (let o = 0; o < x.length; o++) a[o] = (v[o] - seen[o]) / TAU;
          if (follow) filter.moveTo(at);
          filter.apply(a);
          for (let o = 0; o < x.length; o++) {
            v[o] = rate[o] + leap * TAU * a[o];
            x[o] = at[o] + leap * TAU * v[o];
          }
          for (let m = 0; m < creep.length; m++) creep[m] = strain[m] + leap * (creep[m] - strain[m]);
        }
      });
      const worst = Math.max(...track.map((p, f) => (p.every(Number.isFinite) ? gap(p, truth[f]) : Infinity)));
      line[`${12 / leap}/frame c${c} θ${theta}${follow ? "" : " fixed B"}`] = worst < 10 ? worst.toFixed(4) : "unstable";
    }
    table[`${id}, kick ${speed}`] = line;
  }
}
console.log("Largest node error against the reference");
console.table(table);
