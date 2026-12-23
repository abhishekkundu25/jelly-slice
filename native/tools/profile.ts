// Usage: node native/tools/profile.ts [--reference] [scenario ...]
// Self time per function for each scenario, from the sampling profiler of V8.
import { Session } from "node:inspector/promises";
import { createPhysics as createReference } from "../../bench/reference/physics/index.ts";
import { takeTurn } from "../../bench/lock.ts";
import { FRAME, SCENARIOS } from "../../bench/scenarios.ts";
import { createPhysics } from "../../src/physics/index.ts";

const args = process.argv.slice(2);
const create = args.includes("--reference") ? createReference : createPhysics;
const names = args.filter((a) => !a.startsWith("--"));
await takeTurn();
for (const scenario of SCENARIOS.filter((s) => names.length === 0 || names.includes(s.name))) {
  const play = (count: number) => {
    let spent = 0;
    for (let r = 0; r < count; r++) {
      const physics = create();
      scenario.setUp(physics);
      for (let f = 0; f < scenario.frames; f++) {
        scenario.act?.(physics, f);
        const start = performance.now();
        physics.step(FRAME);
        spent += performance.now() - start;
      }
    }
    return spent / count / scenario.frames;
  };
  play(3);
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: 200 });
  await session.post("Profiler.start");
  const perFrame = play(8);
  const { profile } = await session.post("Profiler.stop");
  session.disconnect();
  const self = new Map<string, number>();
  const names2 = new Map(profile.nodes.map((n) => [n.id, n.callFrame.functionName || "(anonymous)"]));
  profile.samples!.forEach((id) => self.set(names2.get(id)!, (self.get(names2.get(id)!) ?? 0) + 1));
  const all = profile.samples!.length;
  console.log(`\n${scenario.name}: ${perFrame.toFixed(3)} ms per frame`);
  for (const [name, n] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(`${((100 * n) / all).toFixed(1).padStart(6)}%  ${name}`);
}
