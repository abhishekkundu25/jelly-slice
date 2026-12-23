// Usage: node bench/research/arithmetic/holdout.ts
// The scenes that nobody may tune on, once for each kernel that was chosen before.
import { HOLDOUT } from "../../holdout.ts";
import { wide } from "./graph.ts";
import { type Kernel, leanKernel, shaderKernel } from "./kernel.ts";
import { lean } from "./lean.ts";
import { errorOf } from "./world.ts";

const halves = ["loss", "shear", "stress"] as const;
const kernels: readonly Kernel[] = [
  shaderKernel("shader"),
  leanKernel("lean", lean()),
  leanKernel("lean, 16 bits for loss, shear, stress", lean({ halves })),
  leanKernel("calm cells below 1e-3", lean({ calmBelow: 1e-3 })),
  leanKernel("calm, soften every 4", lean({ calmBelow: 1e-3, softenEvery: 4 })),
  leanKernel("fold every 2, soften every 4", lean({ foldEvery: 2, softenEvery: 4 })),
  leanKernel("fold 2, soften 4, 16 bits", lean({ foldEvery: 2, softenEvery: 4, halves })),
];
for (const kernel of kernels) {
  const errors = HOLDOUT.map((scene) => `${scene.name} ${errorOf(kernel, scene).toExponential(1)}`);
  console.log(kernel.name.padEnd(40), String(Math.round(wide(kernel.cost(0, kernel.tally.calm / (kernel.tally.all || 1)).counts))), errors.join("  "));
}
