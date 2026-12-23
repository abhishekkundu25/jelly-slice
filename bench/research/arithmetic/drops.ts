// Usage: node bench/research/arithmetic/drops.ts [--runs 16] [--from 1] '{}' '{ volume: "gradient" }' ...
// Random scenes of our own: any mould and material, thrown, kicked and pulled. For every choice of the kernel the errors
// of all scenes in order, next to the shader's kernel and to the reference after a nudge.
import type { MouldId } from "../../../src/core/types.ts";
import { mould, type Scenario } from "../../scenarios.ts";
import { type Kernel, leanKernel, shaderKernel } from "./kernel.ts";
import { lean, PARTS } from "./lean.ts";
import { errorOf, gap, play, reference } from "./world.ts";

const args = process.argv.slice(2);
const option = (name: string, usual: number) => { const at = args.indexOf(name); return at < 0 ? usual : Number(args.splice(at, 2)[1]); };
const runs = option("--runs", 16), from = option("--from", 1);

function scene(seed: number, nudge = 0): Scenario {
  let s = seed * 7919;
  const next = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  for (let i = 0; i < 4; i++) next();
  const about = (most: number) => most * (2 * next() - 1);
  const id = (["pudding", "cube", "dome", "heart", "ring", "star", "bear"] as MouldId[])[seed % 7];
  const firmness = 0.1 + 0.8 * next(), damping = 0.05 + 0.6 * next(), height = 0.02 + 0.8 * next();
  const kick = [about(4), 6 * next(), about(4)] as const, far = [about(0.6), 0.7 * next(), about(0.6)] as const, pulls = seed % 2 === 0;
  const spot = [about(0.7), 0.3 + 0.4 * next(), about(0.7)] as const;
  return {
    name: `random ${seed} ${nudge}`, frames: 180,
    setUp(p) {
      p.material.firmness = firmness;
      p.material.damping = damping;
      p.addBody(mould(id), [0, height, 0]);
    },
    act(p, frame) {
      if (frame === 0 && nudge) p.impulse([0, height + 0.5, 0], 3, [nudge, 0, 0]);
      if (!pulls && frame === 70) p.impulse([spot[0], spot[1], spot[2]], 1, [...kick]);
      if (!pulls) return;
      if (frame === 60) p.grab(p.bodies.keys().next().value!, [...spot], 0.4);
      const t = Math.min(1, (frame - 60) / 50);
      if (frame > 60 && frame < 120) p.moveGrab(1, [spot[0] + far[0] * t, spot[1] + far[1] * t, spot[2] + far[2] * t]);
      if (frame === 120) p.releaseGrab(1);
    },
  };
}

const seeds = Array.from({ length: runs }, (_, i) => from + i);
const show = (name: string, errors: number[]) => {
  const sorted = [...errors].sort((a, b) => a - b);
  console.log(name.padEnd(48), `over 0.004: ${errors.filter((e) => !(e < 0.004)).length}/${runs}`, " median", sorted[runs >> 1].toExponential(1), " all", errors.map((e) => e.toExponential(0)).join(" "));
};
for (const nudge of [1e-7, 1e-6, 1e-5]) {
  show(`reference, nudged by ${nudge} units/s`, seeds.map((seed) => {
    const truth = play(reference(), scene(seed));
    return Math.max(...play(reference(), scene(seed, nudge)).map((x, f) => gap(x, truth[f])));
  }));
}
const kernels: Kernel[] = [shaderKernel("shader"), ...args.map((text) => leanKernel(text, lean(new Function("PARTS", `return (${text})`)(PARTS))))];
for (const kernel of kernels) show(kernel.name, seeds.map((seed) => errorOf(kernel, scene(seed))));
