// Usage: node bench/research/renormalise/final.ts
// The held-out scenes under the Lookalike standard. To be run once, when nothing will be changed any more.
import type { Physics } from "../../../src/core/types.ts";
import { HOLDOUT } from "../../holdout.ts";
import { adaptive, coarse, failed, HARMLESS, hold, holdCrowd, worst, type Maker } from "./lab.ts";
import type { Scene } from "./scenes.ts";
import { coarsen } from "./solver/coarsen.ts";

/** What the standard has to know of each script: the frame of the last input, and the way of the push or the pull. */
const ABOUT: Record<string, Partial<Scene> & Pick<Scene, "action" | "free">> = {
  "soft ring": { action: "hit", free: 90, way: [-5, 6] },
  "firm bear": { action: "hit", free: 60, way: [0, 1] },
  "pulled star": { action: "grab and stretch", free: 140, way: [1, 0], hand: { point: [0.9, 0.5, 0], from: 20, until: 140, travel: 1 } },
  "halved heart": { action: "slice", free: 40 },
  "fine pudding": { action: "drop", free: 0 },
};

/** The scripts make their own shapes, which a coarse engine has to widen. */
function widening(make: Maker, factor: number): Maker {
  return () => {
    const engine = make(), physics = engine.physics, add = physics.addBody.bind(physics);
    physics.addBody = (shape, offset, velocity) => add(coarsen(shape, factor), offset, velocity);
    return engine;
  };
}

const VARIANTS: Record<string, Maker> = {
  "8 substeps": HARMLESS["8 substeps"].make, "24 substeps": HARMLESS["24 substeps"].make,
  coarse: widening(coarse(2), 2), "fine 480": widening(coarse(1, 480), 1), adaptive: adaptive(),
};
for (const scenario of HOLDOUT) {
  const scene: Scene = {
    name: scenario.name, frames: scenario.frames, ...ABOUT[scenario.name],
    start({ physics }: { physics: Physics }) {
      scenario.setUp(physics);
      return { act: (frame) => scenario.act?.(physics, frame) };
    },
  };
  for (const [name, make] of Object.entries(VARIANTS)) {
    const findings = scene.action === "slice" ? holdCrowd(scene, make) : hold(scene, make);
    const bad = failed(findings).sort((a, b) => b.share - a.share), top = worst(findings);
    console.log(scene.name.padEnd(13), name.padEnd(12), bad.length ? bad.slice(0, 6).map((f) => `${f.quantity} ${f.reference.toFixed(2)} -> ${f.other.toFixed(2)} (${f.share.toFixed(1)})`).join("; ") : `passes, nearest ${top.quantity} ${top.share.toFixed(2)}`);
  }
}
