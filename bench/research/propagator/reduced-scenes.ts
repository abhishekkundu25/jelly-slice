// Usage: node bench/research/propagator/reduced-scenes.ts [holdout]
// The reduced model inside whole scenes: the real solver runs while a hand, a tool or a knife is at work and until the
// gate opens, then the reduced model. Every mould and material gets its own model and its own calibration of the gate,
// both from random kicks and never from the scene.
import type { MouldId, Physics } from "../../../src/core/types.ts";
import { HOLDOUT } from "../../holdout.ts";
import { calibrate, Pilot, score } from "./gate.ts";
import { collect, DEFAULTS, Fast, stand, train } from "./reduced.ts";
import { FRAME, gap, reference, SCENARIOS, type Scenario } from "./world.ts";

const last = process.argv[2] === "holdout";
const scenes = last ? HOLDOUT : SCENARIOS.filter(({ name }) => name !== "stack" && name !== "chop");
const INPUTS = ["impulse", "blast", "grab", "moveGrab", "releaseGrab", "splitBody", "addBody"];

/** The mould of a scene, by the name of the shape it puts down. */
const MOULDS: Record<string, MouldId> = {
  land: "pudding", wobble: "pudding", rest: "pudding", stretch: "cube", poke: "dome", "soft ring": "ring", "firm bear": "bear", "pulled star": "star", "halved heart": "heart",
};
const models = new Map<string, { on: ReturnType<typeof stand>; fast: Fast; gate: ReturnType<typeof calibrate> }>();

function run(scene: Scenario) {
  const truth = reference(), world = reference();
  scene.setUp(truth);
  scene.setUp(world);
  const { firmness, damping } = world.material, id = MOULDS[scene.name];
  const key = `${id} ${firmness} ${damping}`;
  let ready = models.get(key);
  if (!ready) {
    const on = stand(id, { firmness, damping }), fast = new Fast(train(on, DEFAULTS, collect(on, DEFAULTS)));
    models.set(key, (ready = { on, fast, gate: calibrate(on, fast) }));
  }
  const { on: { start }, fast, gate } = ready;

  const pilot = new Pilot(fast, start);
  let touched = false, holding = false;
  const placed = new Float32Array(start.x.length);
  let reduced = false, inside = 0;
  const back = () => {
    pilot.reset();
    if (!reduced) return;
    fast.write(world, start, inside * FRAME);
    reduced = false;
  };
  const watched = new Proxy(world as Physics, {
    get(target, name) {
      const value = Reflect.get(target, name);
      if (typeof value !== "function") return value;
      return (...values: unknown[]) => {
        if (INPUTS.includes(String(name))) {
          back();
          touched = true;
          if (name === "grab") holding = true;
          if (name === "releaseGrab") holding = false;
        }
        return Reflect.apply(value, target, values);
      };
    },
    set: (target, name, value) => Reflect.set(target, name, value),
  });

  let worst = 0, fewest = Infinity, few = 0, first = 0;
  for (let f = 0; f < scene.frames; f++) {
    touched = false;
    scene.act?.(truth, f);
    scene.act?.(watched, f);
    if (world.tools.length > 0) back();
    truth.step(FRAME);
    if (reduced) {
      fast.step();
      fast.place(placed);
      few++;
      inside++;
    } else {
      world.step(FRAME);
      // A sleeping jelly costs nothing already.
      const asleep = world.list.every((body) => body.asleep);
      if (!touched && !holding && !asleep && world.tools.length === 0 && world.pool.x.length === start.x.length && world.list.length === 1) {
        const seen = pilot.see(world);
        if (seen) {
          fewest = Math.min(fewest, seen.trial);
          if (score(gate, seen) <= gate.threshold) {
            reduced = true;
            inside = 0;
            fast.place(placed);
            first ||= f + 1;
          }
        }
      }
    }
    const e = world.pool.x.length === truth.pool.x.length ? gap(reduced ? placed : world.pool.x, truth.pool.x) : Infinity;
    worst = Math.max(worst, e);
  }
  return {
    "gate threshold": gate.threshold.toFixed(4), "best trial": fewest === Infinity ? "-" : fewest.toFixed(4), "first hand-over": first || "never",
    "frames on the reduced model": `${Math.round((100 * few) / scene.frames)}%`, "largest error": worst.toFixed(4), tracks: worst < 0.004 ? "yes" : "",
  };
}

const table: { [name: string]: { [column: string]: string | number } } = {};
for (const scene of scenes) {
  // 14 000 cells: the recordings for training would need more than 5 GB.
  if (scene.name === "fine pudding") continue;
  table[scene.name] = run(scene);
}
console.table(table);
