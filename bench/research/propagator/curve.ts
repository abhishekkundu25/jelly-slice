// Usage: node bench/research/propagator/curve.ts [mould]
// The reduced model: error against cost, and error against amplitude. Hand-over 6 frames after the kick, no gate.
import type { MouldId } from "../../../src/core/types.ts";
import { takeTurn } from "../../lock.ts";
import { awake, collect, DEFAULTS, Fast, type Options, randomKick, stand, train } from "./reduced.ts";
import { gap, kick, load, random } from "./world.ts";

const id = (process.argv[2] ?? "pudding") as MouldId;
const WAIT = 6, FRAMES = 60, TESTS = 40;
const on = stand(id);
const { world, start } = on;
const record = collect(on, { ...DEFAULTS, modes: 200 });
const placed = new Float32Array(start.x.length);
const quantile = (a: number[], q: number) => a.slice().sort((p, r) => p - r)[Math.floor(q * a.length)].toFixed(4);

function test(fast: Fast, speed: number, fixed: boolean) {
  const next = random(77), errors: number[] = [], sizes: number[] = [];
  for (let t = 0; t < TESTS; t++) {
    let push = randomKick(on, next, speed);
    if (fixed) {
      const s = speed / Math.hypot(...push.velocity);
      push = { ...push, velocity: [push.velocity[0] * s, push.velocity[1] * s, push.velocity[2] * s] };
    }
    load(world, start);
    kick(world, push);
    let worst = 0, size = 0;
    for (let f = 1; f <= FRAMES; f++) {
      awake(world);
      size = Math.max(size, gap(world.pool.x, start.x));
      if (f < WAIT) continue;
      if (f === WAIT) fast.read(world, start);
      else fast.step();
      fast.place(placed);
      worst = Math.max(worst, gap(placed, world.pool.x));
    }
    errors.push(worst);
    sizes.push(size);
  }
  return {
    "largest motion, median": quantile(sizes, 0.5), "error, median": quantile(errors, 0.5), p90: quantile(errors, 0.9),
    "< 0.004": `${Math.round((100 * errors.filter((e) => e < 0.004).length) / TESTS)}%`,
  };
}

const sets: Partial<Options>[] = [
  { modes: 16, products: 0 }, { modes: 32, products: 0 }, { modes: 64, products: 0 }, { modes: 128, products: 0 }, { modes: 200, products: 0 },
  { modes: 32, products: 16 }, { modes: 64, products: 16 }, { modes: 128, products: 16 }, { modes: 200, products: 16 },
];
const costs: { [name: string]: { [column: string]: string | number } } = {};
const all = sets.map((set) => {
  const fast = new Fast(train(on, { ...DEFAULTS, ...set }, record)), { model } = fast;
  const name = `${set.modes} modes, ${set.products ? `products of ${set.products}` : "linear"}`;
  costs[name] = {
    "MFLOP step": ((2 * model.step.length) / 1e6).toFixed(4), "MFLOP nodes": ((2 * model.shapes.length) / 1e6).toFixed(3),
    "model MB": ((model.shapes.byteLength + model.step.byteLength + model.basis.data.byteLength) / 1e6).toFixed(1), ...test(fast, 10, false),
  };
  return { name, fast };
});
const amplitude: { [name: string]: { [column: string]: string } } = {};
for (const speed of [0.5, 1, 2, 4, 7, 10, 14, 20]) {
  const linear = test(all[3].fast, speed, true), bent = test(all[7].fast, speed, true);
  amplitude[`kick ${speed}`] = {
    "largest motion, median": linear["largest motion, median"], "linear 128: median": linear["error, median"], "p90": linear.p90, "< 0.004": linear["< 0.004"],
    "with products: median": bent["error, median"], "p90 ": bent.p90, "< 0.004 ": bent["< 0.004"],
  };
}

await takeTurn();
const time = (work: () => void) => {
  let least = Infinity;
  for (let turn = 0; turn < 5; turn++) {
    const clock = performance.now();
    for (let i = 0; i < 300; i++) work();
    least = Math.min(least, (performance.now() - clock) / 300);
  }
  return least * 1000;
};
load(world, start);
kick(world, { center: [0, 1.4, 0], radius: 1.6, velocity: [9, 0, 3] });
for (let f = 0; f < 6; f++) awake(world);
const real = time(() => awake(world));
for (const { name, fast } of all) {
  fast.read(world, start);
  const step = time(() => fast.step()), nodes = time(() => fast.place(placed));
  Object.assign(costs[name], { "step us": step.toFixed(1), "nodes us": nodes.toFixed(1), "times faster, with nodes": (real / (step + nodes)).toFixed(1), "step only": (real / step).toFixed(0) });
}
console.log(`${id}: error over ${FRAMES} frames after ${TESTS} unseen kicks of up to 10 units/s, and cost of a frame. Reference: ${real.toFixed(0)} us.`);
console.table(costs);
console.log("Error against amplitude (training kicks went up to 10)");
console.table(amplitude);
