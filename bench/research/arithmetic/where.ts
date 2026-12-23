// Usage: node bench/research/arithmetic/where.ts scene '{ creepEvery: 3 }'
// When and where the error arises.
import { SCENARIOS } from "../../scenarios.ts";
import { leanKernel } from "./kernel.ts";
import { lean } from "./lean.ts";
import { play, reference, swapped } from "./world.ts";

const [name, text] = process.argv.slice(2);
const scene = SCENARIOS.find((s) => s.name === name)!;
const a = play(reference(), scene), b = play(swapped(leanKernel(text, lean((0, eval)(`(${text})`)))), scene);
a.forEach((x, f) => {
  const d = Array.from({ length: x.length / 3 }, (_, n) => Math.hypot(x[3 * n] - b[f][3 * n], x[3 * n + 1] - b[f][3 * n + 1], x[3 * n + 2] - b[f][3 * n + 2]));
  const worst = d.indexOf(Math.max(...d));
  const sorted = [...d].sort((p, q) => q - p);
  if (f % 10 === 9) console.log(`${f + 1}: max ${sorted[0].toExponential(1)} at node ${worst} y=${x[3 * worst + 1].toFixed(2)}, 10th ${sorted[9].toExponential(1)}, median ${sorted[d.length >> 1].toExponential(1)}`);
});
