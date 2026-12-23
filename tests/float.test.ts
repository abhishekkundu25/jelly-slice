import * as THREE from "three";
import { expect, test } from "vitest";
import { createFloat } from "../src/app/float.ts";
import { Lab } from "../src/app/lab.ts";
import type { Bench } from "../src/app/tool.ts";
import { View } from "../src/app/view.ts";
import { FLAVOURS } from "../src/render/index.ts";

const FRAME = 1 / 60;

test.each(["pudding", "cube", "ring", "bear", "octopus"] as const)("a %s leaves the table without gravity, stays near, and falls back", (mould) => {
  const silent = new Proxy({}, { get: () => () => {} }) as never;
  const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
  const view = new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas);
  const lab = new Lab(silent, silent, view);
  const float = createFloat({ lab, view, stage: silent, audio: silent } as Bench);
  lab.reset(mould, FLAVOURS[0]!);
  const [id, { surface }] = [...lab.pieces][0]!;
  const low = () => surface.position.reduce((least, y, i) => (i % 3 === 1 ? Math.min(least, y) : least), Infinity);
  const run = (seconds: number, each = () => {}) => {
    for (let i = 0; i < seconds / FRAME; i++) {
      float.update(FRAME, FRAME);
      lab.step(FRAME, false);
      each();
    }
  };
  run(1.5);
  float.on = true;
  run(2);
  expect(low()).toBeGreaterThan(0.1);
  let furthest = 0;
  run(5, () => (furthest = Math.max(furthest, lab.centre(id).y)));
  expect(furthest).toBeLessThan(2.4);
  float.on = false;
  run(2);
  expect(low()).toBeLessThan(0.02);
  expect(lab.pieces.size).toBe(1);
});
