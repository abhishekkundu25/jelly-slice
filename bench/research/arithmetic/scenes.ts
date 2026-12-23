// Usage: node bench/research/arithmetic/scenes.ts [--f64]
// Whole scenes with each kernel in the solver, and what a cell costs.
import { SCENARIOS } from "../../scenarios.ts";
import { leanKernel, shaderKernel } from "./kernel.ts";
import { lean } from "./lean.ts";
import { errorOf } from "./world.ts";

const precision = process.argv.includes("--f64") ? "f64" : "f32";
const names = ["land", "wobble", "stretch", "poke", "rest"];
const kernels = [shaderKernel("shader", precision), leanKernel("lean", lean(), precision)];
console.table(kernels.map((kernel) => ({
  kernel: kernel.name,
  ...Object.fromEntries(names.map((name) => [name, errorOf(kernel, SCENARIOS.find((s) => s.name === name)!, precision).toExponential(1)])),
})));
