// Usage: node bench/run.ts [scene ...] [--rounds 9] [--fresh] [--holdout]
// Times the solver in src against the frozen reference on the same scripts, and checks that the jelly is the same.
// Whole runs of both alternate in random order. With --fresh every run gets a process of its own.
import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import type { BodyState, Physics } from "../src/core/types.ts";
import { deformSurface } from "../src/geometry/index.ts";
import { createPhysics } from "../src/physics/index.ts";
import { deformSurface as referenceDeform } from "./reference/deform.ts";
import { createPhysics as createReference } from "./reference/physics/index.ts";
import { HOLDOUT } from "./holdout.ts";
import { takeTurn } from "./lock.ts";
import { FRAME, SCENARIOS, type Scenario } from "./scenarios.ts";

/** Substeps of the solver per frame of a scenario. */
const SUBSTEPS = 12;

const ENGINES = {
  reference: { create: createReference, deform: referenceDeform },
  now: { create: createPhysics, deform: deformSurface },
};
type Engine = keyof typeof ENGINES;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name) && args.splice(args.indexOf(name), 1).length > 0;
const option = (name: string) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const rounds = Number(option("--rounds") ?? 9);
/** Set in the processes that --fresh starts: which engine to time. */
const only = option("--only") as Engine | undefined;
const fresh = flag("--fresh");
const holdout = flag("--holdout");
const scenes = (holdout ? HOLDOUT : SCENARIOS).filter((s) => args.length === 0 || args.includes(s.name));

/** Milliseconds per frame in `step`, and in deforming the surfaces of all moving bodies. */
interface Times {
  readonly step: number[];
  readonly deform: number[];
}

function time(scenario: Scenario, engine: Engine): Times {
  const { create, deform } = ENGINES[engine];
  const physics = create();
  scenario.setUp(physics);
  const times: Times = { step: [], deform: [] };
  const surfaces = new Map<BodyState, { position: Float32Array; normal: Float32Array }>();
  for (let f = 0; f < scenario.frames; f++) {
    scenario.act?.(physics, f);
    for (const body of physics.bodies.values()) {
      const size = body.shape.surface.rest.length;
      if (!surfaces.has(body)) surfaces.set(body, { position: new Float32Array(size), normal: new Float32Array(size) });
    }
    let start = performance.now();
    physics.step(FRAME);
    times.step.push(performance.now() - start);
    const moving = [...physics.bodies.values()].filter((body) => body.velocity.some((v) => v !== 0));
    start = performance.now();
    for (const body of moving) deform(body.shape, body.position, surfaces.get(body)!);
    times.deform.push(performance.now() - start);
  }
  return times;
}

function timeFresh(scenario: Scenario, engine: Engine): Times {
  const child = spawnSync(process.execPath, [
    fileURLToPath(import.meta.url), scenario.name, "--only", engine, ...(holdout ? ["--holdout"] : []),
  ], { encoding: "utf8" });
  if (child.status !== 0) throw new Error(child.stderr);
  return JSON.parse(child.stdout);
}

/** What both solvers keep in their pool in the same layout. */
interface Inside extends Physics {
  readonly pool: Record<"x" | "v" | "creep", Float64Array>;
  readonly list: readonly { readonly asleep: boolean; readonly cellCount: number }[];
}

/** FNV-1a over the bits of the numbers, 32 at a time. */
function hash(numbers: Float64Array, seed: number): number {
  let h = seed;
  for (const word of new Uint32Array(numbers.buffer, numbers.byteOffset, 2 * numbers.length)) h = Math.imul(h ^ word, 16777619);
  return h >>> 0;
}

/** Plays both side by side and compares position, velocity, creep strain and events after every frame. */
function check(scenario: Scenario) {
  const [a, b] = [createReference(), createPhysics()] as unknown as Inside[];
  let print = [2166136261, 2166136261];
  let changed = -1, worst = 0, awake = 0, cells = 0;
  for (const world of [a, b]) scenario.setUp(world);
  for (let f = 0; f < scenario.frames; f++) {
    const events = [a, b].map((world) => {
      scenario.act?.(world, f);
      world.step(FRAME);
      return JSON.stringify([world.drainImpacts(), world.drainTears()]);
    });
    print = [a, b].map((world, i) => (["x", "v", "creep"] as const).reduce((h, name) => hash(world.pool[name], h), print[i]));
    if (changed < 0 && (print[0] !== print[1] || events[0] !== events[1])) changed = f;
    const p = a.pool.x, q = b.pool.x;
    if (p.length !== q.length) worst = Infinity;
    else for (let o = 0; o < p.length; o += 3) worst = Math.max(worst, Math.hypot(p[o] - q[o], p[o + 1] - q[o + 1], p[o + 2] - q[o + 2]));
    cells = a.list.reduce((sum, body) => sum + body.cellCount, 0);
    awake += a.list.reduce((sum, body) => sum + (body.asleep ? 0 : body.cellCount), 0);
  }
  const same = changed < 0 ? `exact ${print[0].toString(16).padStart(8, "0")}` : `differs from frame ${changed}, by ${worst.toExponential(1)} at most`;
  return { cells, awake: awake / scenario.frames, same };
}

const mean = (a: readonly number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const quantile = (a: readonly number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];
const ms = (x: number) => +x.toFixed(3);

if (only) {
  time(scenes[0], only);
  console.log(JSON.stringify(time(scenes[0], only)));
} else {
  await takeTurn();
  console.log(`Node ${process.versions.node}, V8 ${process.versions.v8}, ${cpus()[0].model}, one core. ${rounds} runs each, ${fresh ? "every run in a fresh process" : "one process"}.`);
  const times: Record<string, Record<string, number>> = {}, results: Record<string, Record<string, string | number>> = {};
  for (const scenario of scenes) {
    const { cells, awake, same } = check(scenario);
    const runs: Record<Engine, Times[]> = { reference: [], now: [] };
    const order = Array.from({ length: 2 * rounds }, (_, i): [Engine, number] => [i % 2 ? "now" : "reference", Math.random()]).sort((x, y) => x[1] - y[1]);
    if (!fresh) for (const engine of ["reference", "now"] as const) time(scenario, engine);
    for (const [engine] of order) runs[engine].push((fresh ? timeFresh : time)(scenario, engine));
    // The median over the runs of the mean over a run, which counts every frame once.
    const summary = (engine: Engine, part: keyof Times) => quantile(runs[engine].map((run) => mean(run[part])), 0.5);
    const frames = (engine: Engine) => runs[engine].flatMap((run) => run.step);
    const [a, b, c, d] = [summary("reference", "step"), summary("now", "step"), summary("reference", "deform"), summary("now", "deform")];
    times[scenario.name] = {
      "ref step": ms(a), "ref p50": ms(quantile(frames("reference"), 0.5)), "ref p95": ms(quantile(frames("reference"), 0.95)),
      step: ms(b), p50: ms(quantile(frames("now"), 0.5)), p95: ms(quantile(frames("now"), 0.95)),
      "ref deform": ms(c), deform: ms(d),
    };
    results[scenario.name] = {
      cells, "awake, mean": Math.round(awake),
      "ref M cell-substeps/s": +((awake * SUBSTEPS) / a / 1000).toFixed(1), "M cell-substeps/s": +((awake * SUBSTEPS) / b / 1000).toFixed(1),
      "x step": +(a / b).toFixed(2), "x deform": +(c / d).toFixed(2), "x both": +((a + c) / (b + d)).toFixed(2), state: same,
    };
  }
  console.log("Milliseconds per frame");
  console.table(times);
  console.table(results);
}
