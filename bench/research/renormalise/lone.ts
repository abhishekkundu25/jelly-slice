// Usage: node bench/research/renormalise/lone.ts [coarse|naive|harmless|...] [scene]
// Holds variants of the solver against the Lookalike standard in all scenes with one jelly.
import { adaptive, coarse, failed, HARMLESS, hold, naive, worst, type Maker } from "./lab.ts";
import { LONE, MATERIALS } from "./scenes.ts";

const VARIANTS: Record<string, { make: Maker; nudge?: number }> = {
  coarse: { make: coarse(2) },
  "coarse 480": { make: coarse(2, 480) },
  "coarse 720": { make: coarse(2, 720) },
  "coarse 240": { make: coarse(2, 240) },
  "fine 480": { make: coarse(1, 480) },
  "fine 360": { make: coarse(1, 360) },
  "fine 240": { make: coarse(1, 240) },
  "three times": { make: coarse(3) },
  adaptive: { make: adaptive() },
  naive: { make: naive(2, 360) },
  "naive 720": { make: naive(2, 720) },
  ...HARMLESS,
};

const [which = "coarse", wanted] = process.argv.slice(2);
const names = which === "all" ? Object.keys(VARIANTS) : which === "harmless" ? Object.keys(HARMLESS) : [which];
const scenes = [...LONE, ...MATERIALS].filter((scene) => !wanted || scene.name === wanted);
for (const name of names) {
  const { make, nudge } = VARIANTS[name];
  let passed = 0, sum = 0;
  for (const scene of scenes) {
    const findings = hold(scene, make, nudge), bad = failed(findings).sort((a, b) => b.share - a.share), top = worst(findings);
    if (!bad.length) passed++;
    // Root mean square of the shares, with single wild ones cut off. Not part of the rule, only a way to compare variants.
    for (const { share } of findings) sum += Math.min(3, share) ** 2 / findings.length / scenes.length;
    const text = bad.slice(0, 5).map((f) => `${f.quantity} ${f.reference.toFixed(2)} -> ${f.other.toFixed(2)} (${f.share.toFixed(1)})`).join("; ");
    console.log(name.padEnd(15), scene.name.padEnd(20), bad.length ? text : `passes, nearest ${top.quantity} ${top.share.toFixed(2)}`);
  }
  console.log(`${name}: ${passed} of ${scenes.length}, mean share ${Math.sqrt(sum).toFixed(3)}\n`);
}
