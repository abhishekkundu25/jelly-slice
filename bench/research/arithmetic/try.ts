// Usage: node bench/research/arithmetic/try.ts '{ creepEvery: 3 }' ...
// The error of any choices, one row each, after the instructions in 32 and in 16 bits and the cycles in 32 bits.
import { SCENARIOS } from "../../scenarios.ts";
import { cycles, wide } from "./graph.ts";
import { leanKernel } from "./kernel.ts";
import { lean, PARTS } from "./lean.ts";
import { errorOf } from "./world.ts";

const scenes = ["land", "wobble", "stretch", "poke", "rest"].map((name) => SCENARIOS.find((s) => s.name === name)!);
for (const text of process.argv.slice(2)) {
  const kernel = leanKernel(text, lean(new Function("PARTS", `return (${text})`)(PARTS)));
  const errors = scenes.map((scene) => errorOf(kernel, scene));
  const calm = kernel.tally.calm / kernel.tally.all;
  const { counts } = kernel.cost(0, calm);
  console.log(wide(counts).toFixed(0).padStart(4), counts.half.toFixed(0).padStart(4), cycles(counts).toFixed(0).padStart(4), errors.map((e) => e.toFixed(5).padStart(8)).join(" "), Math.max(...errors) < 0.004 ? "pass" : "FAIL", calm ? `${(100 * calm).toFixed(0)}% calm` : "", text);
}
