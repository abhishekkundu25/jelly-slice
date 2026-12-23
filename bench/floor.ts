// Usage: node bench/floor.ts [scenario ...] [--seeds 20]
// How far the reference strays from itself when every node starts with an invisible, random nudge.
// No method that is not exact to the bit can be asked to track a scene more closely than this.
import type { Physics } from "../src/core/types.ts";
import { createPhysics } from "./reference/physics/index.ts";
import { FRAME, SCENARIOS, type Scenario } from "./scenarios.ts";

const args = process.argv.slice(2);
const flag = args.indexOf("--seeds");
const seeds = flag < 0 ? 20 : Number(args.splice(flag, 2)[1]);
/** Units per second, on each axis of each node. */
const NUDGE = 1e-4;
/** The Tracking test of the protocol. */
const TOLERANCE = 0.004;

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function play(scenario: Scenario, seed: number, visit: (frame: number, physics: Physics) => void): void {
  const physics = createPhysics();
  scenario.setUp(physics);
  const next = random(seed);
  if (seed) for (const { velocity } of physics.bodies.values()) for (let i = 0; i < velocity.length; i++) velocity[i] += NUDGE * (2 * next() - 1);
  for (let f = 0; f < scenario.frames; f++) {
    scenario.act?.(physics, f);
    physics.step(FRAME);
    visit(f, physics);
  }
}

const rows: Record<string, Record<string, unknown>> = {};
for (const scenario of SCENARIOS.filter((s) => args.length === 0 || args.includes(s.name))) {
  const truth: Float32Array[][] = [];
  play(scenario, 0, (_, p) => truth.push([...p.bodies.values()].map((b) => b.position.slice())));
  const worst: number[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    let most = 0;
    play(scenario, seed, (f, p) => {
      if (p.bodies.size !== truth[f].length) most = Infinity;
      let i = 0;
      for (const { position: a } of p.bodies.values()) {
        const b = truth[f][i++];
        if (!b || a.length !== b.length) most = Infinity;
        else for (let o = 0; o < a.length; o += 3) most = Math.max(most, Math.hypot(a[o] - b[o], a[o + 1] - b[o + 1], a[o + 2] - b[o + 2]));
      }
    });
    worst.push(most);
  }
  worst.sort((a, b) => a - b);
  rows[scenario.name] = {
    "median of max": worst[seeds >> 1].toExponential(1), "worst of max": worst[seeds - 1].toExponential(1),
    [`runs above ${TOLERANCE}`]: `${worst.filter((w) => w > TOLERANCE).length} of ${seeds}`,
  };
}
console.table(rows);
