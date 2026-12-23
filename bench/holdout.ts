import type { MouldId, Physics } from "../src/core/types.ts";
import { createMould, cutBody } from "../src/geometry/index.ts";
import type { Scenario } from "./scenarios.ts";

/**
 * Scenes for the final check only. Nothing may be fitted, tuned or debugged on them: a method that has
 * seen them proves nothing here.
 */
const put = (p: Physics, id: MouldId, height: number, firmness: number, damping: number, cellSize?: number) => {
  p.material.firmness = firmness;
  p.material.damping = damping;
  return p.addBody(createMould(id, cellSize), [0, height, 0]);
};

export const HOLDOUT: readonly Scenario[] = [
  {
    name: "soft ring", frames: 240,
    setUp: (p) => void put(p, "ring", 0.4, 0.12, 0.1),
    act(p, frame) {
      if (frame === 90) p.impulse([0.8, 0.5, 0], 1.2, [-5, 4, 6]);
    },
  },
  {
    name: "firm bear", frames: 240,
    setUp: (p) => void put(p, "bear", 0.8, 0.85, 0.5),
    act(p, frame) {
      if (frame === 60) p.impulse([0, 1.6, 0], 1, [0, 0, 12]);
    },
  },
  {
    name: "pulled star", frames: 240,
    setUp: (p) => void put(p, "star", 0.02, 0.3, 0.2),
    act(p, frame) {
      if (frame === 20) p.grab(p.bodies.keys().next().value!, [0.9, 0.5, 0], 0.4);
      const t = (frame - 20) / 60;
      if (frame > 20 && frame < 140) p.moveGrab(1, [0.9 + 0.5 * Math.sin(5 * t), 0.5 + 0.45 * t, 0.4 * Math.sin(3 * t)]);
      if (frame === 140) p.releaseGrab(1);
    },
  },
  {
    name: "halved heart", frames: 180,
    setUp: (p) => void put(p, "heart", 0.02, 0.5, 0.25),
    act(p, frame) {
      if (frame !== 40) return;
      const body = p.bodies.values().next().value!;
      const result = cutBody(body, { origin: [0.1, 0.4, 0], normal: [0.96, 0, 0.28], roughness: 0, seed: 7 });
      if (result) p.splitBody(body.id, result, false);
    },
  },
  {
    name: "fine pudding", frames: 90,
    setUp: (p) => void put(p, "pudding", 0.3, 0.4, 0.25, 0.06),
  },
];
