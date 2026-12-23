// Usage: node bench/research/renormalise/crowds.ts [variant] [scene]
// Holds ensembles of runs against the reference, in the scenes with many pieces.
import { adaptive, coarse, failed, HARMLESS, holdCrowd, naive, reference, type Maker } from "./lab.ts";
import { CROWDS } from "./scenes.ts";

const VARIANTS: Record<string, Maker> = {
  again: reference, "8 substeps": HARMLESS["8 substeps"].make, coarse: coarse(2), "coarse 720": coarse(2, 720), naive: naive(2, 360),
  adaptive: adaptive(), "adaptive 30": adaptive(30), "adaptive 12": adaptive(12), "always fine": adaptive(Infinity),
};
const [which = "again,8 substeps,coarse,naive", wanted] = process.argv.slice(2);
for (const scene of CROWDS) {
  if (wanted && scene.name !== wanted) continue;
  for (const name of which.split(",")) {
    const start = performance.now();
    const findings = holdCrowd(scene, VARIANTS[name]), bad = failed(findings).sort((a, b) => b.share - a.share);
    console.log(scene.name.padEnd(13), name.padEnd(12), bad.length ? bad.map((f) => `${f.quantity} ${f.reference.toFixed(2)} -> ${f.other.toFixed(2)} (${f.share.toFixed(1)})`).join("; ") : "passes", `  [${((performance.now() - start) / 1000).toFixed(0)} s]`);
  }
}
