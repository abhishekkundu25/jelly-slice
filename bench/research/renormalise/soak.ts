// Usage: node bench/research/renormalise/soak.ts [runs]
// Rough play in every material, in search of a run that blows up. Longer steps leave less margin for that.
import { adaptive, coarse, reference, type Maker } from "./lab.ts";
import { FRAME, random } from "./scenes.ts";
import type { MouldId, Vec3 } from "../../../src/core/types.ts";

const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear"];
const VARIANTS: Record<string, Maker> = { reference, coarse: coarse(2), "always fine": adaptive(Infinity), adaptive: adaptive() };
const runs = +(process.argv[2] ?? 40);

for (const [name, make] of Object.entries(VARIANTS)) {
  let wild = 0, worst = 0, capped = 0;
  const bad: number[] = [];
  for (let seed = 1; seed <= runs; seed++) {
    const next = random(seed), { physics, shape } = make();
    const between = (a: number, b: number) => a + (b - a) * next();
    // Half of the runs without any damping, where nothing hides a gain of energy.
    Object.assign(physics.material, { firmness: next(), damping: seed % 2 ? 0 : between(0, 0.7) });
    for (let i = 0; i < 3; i++) physics.addBody(shape(MOULDS[Math.floor(7 * next())]), [between(-0.3, 0.3), 0.02 + 2 * i, between(-0.3, 0.3)]);
    let top = 0, cap = false;
    for (let frame = 0; frame < 300; frame++) {
      if (frame % 60 === 40) physics.blast([between(-1, 1), 0.1, between(-1, 1)], 1.5, between(3, 9));
      if (frame % 60 === 10) physics.impulse([between(-1, 1), between(0.5, 2), between(-1, 1)], 1, [0, 1, 2].map(() => between(-9, 9)) as unknown as Vec3);
      physics.step(FRAME);
      for (const { position, velocity } of physics.bodies.values()) {
        for (let o = 1; o < position.length; o += 3) top = Math.max(top, position[o]);
        if (velocity.some((v) => Math.abs(v) > 44)) cap = true;
      }
    }
    if (cap) capped++;
    worst = Math.max(worst, top);
    if (top > 12) wild++, bad.push(seed);
  }
  console.log(name.padEnd(12), `${wild} of ${runs} runs went wild, ${capped} met the speed limit, greatest height ${worst.toFixed(1)}`, bad.slice(0, 12).join(" "));
}
