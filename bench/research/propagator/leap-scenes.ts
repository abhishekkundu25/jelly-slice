// Usage: node bench/research/propagator/leap-scenes.ts [holdout]
// Leaping on the scenes of the protocol: error, substeps saved and measured time for several tolerances.
// With "holdout": the chosen setting, once, on the scenes nobody may tune on.
import { HOLDOUT } from "../../holdout.ts";
import { takeTurn } from "../../lock.ts";
import { design, leaping, type Tally } from "./leap.ts";
import { FRAME, gap, reference, SCENARIOS, type Scenario } from "./world.ts";

/** Chosen in leap-tune.ts on three scenes made for that. */
const CHOSEN = 1e-4, CHANGES = 4;
const leap = design(4, 2, 3);

function play(scene: Scenario, tolerance: number, see?: (x: Float64Array, frame: number) => void): { ms: number; tally: Tally } {
  const world = reference();
  const tally = tolerance > 0 ? leaping(world, leap, tolerance, CHANGES) : { real: 1, skipped: 0 };
  scene.setUp(world);
  let ms = 0;
  for (let f = 0; f < scene.frames; f++) {
    scene.act?.(world, f);
    const clock = performance.now();
    world.step(FRAME);
    ms += performance.now() - clock;
    see?.(world.pool.x, f);
  }
  return { ms, tally };
}

const last = process.argv[2] === "holdout";
const scenes = last ? HOLDOUT : SCENARIOS.filter(({ name }) => name !== "stack" && name !== "chop");
const tolerances = last ? [CHOSEN] : [1e-3, 3e-4, CHOSEN, 3e-5, 1e-5];
const table: { [name: string]: { [column: string]: string | number } } = {};
for (const scene of scenes) {
  const truth: Float64Array[] = [];
  play(scene, 0, (x) => truth.push(x.slice()));
  for (const tolerance of tolerances) {
    let worst = 0, lost = false;
    const { tally } = play(scene, tolerance, (x, f) => {
      if (x.length !== truth[f].length) lost = true;
      else worst = Math.max(worst, gap(x, truth[f]));
    });
    table[`${scene.name}, ${tolerance}`] = {
      "largest error": lost ? "other pieces" : worst.toFixed(4), tracks: !lost && worst < 0.004 ? "yes" : "",
      "substeps per real substep": ((tally.real + tally.skipped) / tally.real).toFixed(2),
    };
  }
}
await takeTurn();
for (const scene of scenes) {
  const least = (tolerance: number) => Math.min(...Array.from({ length: 3 }, () => play(scene, tolerance).ms)) / scene.frames;
  const plain = least(0);
  for (const tolerance of tolerances) {
    const ms = least(tolerance);
    Object.assign(table[`${scene.name}, ${tolerance}`], { "reference ms/frame": plain.toFixed(3), "ms/frame": ms.toFixed(3), "times faster": (plain / ms).toFixed(2) });
  }
}
console.table(table);
