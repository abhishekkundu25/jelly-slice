import { createPhysics as createReference } from "../../../bench/reference/physics/index.ts";
import { FRAME, SCENARIOS, type Scenario } from "../../../bench/scenarios.ts";
import type { Physics } from "../../../src/core/types.ts";
import { createPhysics } from "../../../src/physics/index.ts";

/** What both solvers keep in their pool in the same layout. */
interface Inside extends Physics {
  readonly pool: Record<"x" | "v" | "creep", Float64Array>;
}

/** Frames in which the state or the events differ. */
function differences(scenario: Scenario): number {
  const worlds = [createReference(), createPhysics()] as Inside[];
  for (const world of worlds) scenario.setUp(world);
  let count = 0;
  for (let f = 0; f < scenario.frames; f++) {
    const [a, b] = worlds.map((world) => {
      scenario.act?.(world, f);
      world.step(FRAME);
      const bits = (["x", "v", "creep"] as const).map((name) => {
        const { buffer, byteOffset, length } = world.pool[name];
        return new Uint32Array(buffer, byteOffset, 2 * length);
      });
      return { bits, events: JSON.stringify([world.drainImpacts(), world.drainTears()]) };
    });
    if (a.events !== b.events || a.bits.some((list, i) => list.length !== b.bits[i].length || list.some((word, k) => word !== b.bits[i][k]))) count++;
  }
  return count;
}

/** Milliseconds per frame. Browsers round the clock, so only whole runs are timed. */
function time(scenario: Scenario, create: () => Physics): number {
  const physics = create();
  scenario.setUp(physics);
  const start = performance.now();
  for (let f = 0; f < scenario.frames; f++) {
    scenario.act?.(physics, f);
    physics.step(FRAME);
  }
  return (performance.now() - start) / scenario.frames;
}

const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1];

function run(name: string, rounds: number) {
  const scenario = SCENARIOS.find((s) => s.name === name)!;
  const different = differences(scenario);
  const times: [number[], number[]] = [[], []];
  const order = Array.from({ length: 2 * rounds }, (_, i) => ({ which: i % 2, key: Math.random() })).sort((a, b) => a.key - b.key);
  for (const { which } of order) times[which].push(time(scenario, which ? createPhysics : createReference));
  return { different, frames: scenario.frames, reference: median(times[0]), now: median(times[1]) };
}

export type Run = typeof run;
Object.assign(window, { run });
