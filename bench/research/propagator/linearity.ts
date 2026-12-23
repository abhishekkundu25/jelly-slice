// Usage: node bench/research/propagator/linearity.ts
// Kill test 2. How far is the frame map from linear? A settled jelly gets the same kick at growing strength. Its
// departure from the unkicked run is compared with the departure for a very weak kick, scaled up.
// Sleep is switched off: it freezes a weak kick after 0.4 seconds, which is a decision and not part of the motion.
import { FRAME, gap, type Kick, kick, load, only, type Open, save, settled, type Snapshot } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const FRAMES = 60;
const KICKS: Record<string, Kick> = {
  "sideways, top": { center: [0, 1.4, 0], radius: 1.6, velocity: [1, 0, 0.33] },
  "downwards, top": { center: [0, 1.4, 0], radius: 1.6, velocity: [0, -1, 0] },
  "local, side": { center: [0.6, 0.6, 0], radius: 0.5, velocity: [-1, 0.2, 0.3] },
};

function run(world: Open, start: Snapshot, k: Kick, strength: number): Float64Array[] {
  load(world, start);
  if (strength) kick(world, { ...k, velocity: [k.velocity[0] * strength, k.velocity[1] * strength, k.velocity[2] * strength] });
  return Array.from({ length: FRAMES }, () => {
    only(world).quietTime = 0;
    world.step(FRAME);
    return world.pool.x.slice();
  });
}

const minus = (a: Float64Array, b: Float64Array) => a.map((value, i) => value - b[i]);

const table: Record<string, Record<string, string | number>> = {};
for (const id of ["pudding", "cube", "dome"] as MouldId[]) {
  const world = settled(id);
  const start = save(world);
  for (const [name, k] of Object.entries(KICKS)) {
    const still = run(world, start, k, 0);
    const WEAK = 0.05;
    const weak = run(world, start, k, WEAK).map((x, f) => minus(x, still[f]));
    for (const strength of [0.1, 0.5, 1, 2, 4, 9, 18]) {
      const strong = run(world, start, k, strength).map((x, f) => minus(x, still[f]));
      let amplitude = 0, worst = 0;
      strong.forEach((x, f) => {
        amplitude = Math.max(amplitude, gap(x, new Float64Array(x.length)));
        worst = Math.max(worst, gap(x, weak[f].map((value) => (value * strength) / WEAK)));
      });
      table[`${id}, ${name}, ${strength}`] = {
        "largest motion": amplitude.toFixed(4), "error of linear": worst.toFixed(4), share: (worst / amplitude).toFixed(3),
        "within 0.004": worst < 0.004 ? "yes" : "",
      };
    }
  }
}
console.table(table);
