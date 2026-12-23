import * as THREE from "three";
import { expect, test } from "vitest";
import { Lab } from "../src/app/lab.ts";
import { View } from "../src/app/view.ts";
import { FLAVOURS } from "../src/render/index.ts";

const FRAME = 1 / 60;
const flavour = FLAVOURS[0]!;

function createLab(): Lab {
  const silent = new Proxy({}, { get: () => () => {} }) as never;
  const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
  const lab = new Lab(silent, silent, new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas));
  lab.reset("pudding", flavour);
  run(lab, 1.5);
  return lab;
}

function run(lab: Lab, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / FRAME); i++) lab.step(FRAME, false);
}

/** Breaks the jelly into about `count` pieces and throws them about. */
function smash(lab: Lab, count: number): void {
  for (let seed = 1; lab.pieces.size < count && seed < 60; seed++) {
    const id = [...lab.pieces].sort((a, b) => b[1].size - a[1].size)[0]![0];
    const { x, y, z } = lab.centre(id);
    const angle = 2.4 * seed;
    lab.cut(id, { origin: [x, y, z], normal: [Math.cos(angle), 0, Math.sin(angle)], roughness: 0.05, seed }, false);
  }
  for (const id of lab.pieces.keys()) lab.push(id, lab.centre(id).setY(0).normalize().multiplyScalar(5).setY(3));
}

test("rewinding puts a smashed jelly together again, and it goes on living", () => {
  const lab = createLab();
  const [whole] = [...lab.pieces.values()];
  const before = whole!.state.position.slice();
  smash(lab, 12);
  run(lab, 2);
  expect(lab.pieces.size).toBeGreaterThanOrEqual(12);

  while (lab.rewind(FRAME) > 0);
  expect([...lab.pieces.values()]).toEqual([whole]);
  lab.resume();
  run(lab, 2);
  expect(lab.pieces.size).toBe(1);
  before.forEach((v, i) => expect(whole!.state.position[i]).toBeCloseTo(v, 1));

  const top = lab.centre(whole!.state.id).y;
  lab.physics.impulse([0, 1, 0], 2, [0, 6, 0]);
  run(lab, 0.1);
  expect(lab.centre(whole!.state.id).y).toBeGreaterThan(top + 0.01);
  smash(lab, 5);
  expect(lab.pieces.size).toBeGreaterThanOrEqual(5);
});

test("time can be scrubbed both ways before it runs on", () => {
  const lab = createLab();
  smash(lab, 8);
  run(lab, 1);
  const ids = [...lab.pieces.keys()].sort();
  const last = ids.map((id) => lab.centre(id));
  const moved = () => Math.max(...ids.map((id, i) => lab.centre(id).distanceTo(last[i]!)));
  lab.rewind(0.9);
  expect(moved()).toBeGreaterThan(0.05);
  lab.rewind(-5);
  expect([...lab.pieces.keys()].sort()).toEqual(ids);
  expect(moved()).toBeLessThan(0.02);
});

test("rewinding brings back what was taken away", () => {
  const lab = createLab();
  const [id] = [...lab.pieces.keys()];
  lab.physics.impulse([0, 1, 0], 2, [0, 6, 0]);
  run(lab, 0.3);
  lab.remove(id!);
  run(lab, 0.2);
  expect(lab.pieces.size).toBe(0);
  lab.rewind(0.2);
  lab.resume();
  expect([...lab.pieces.keys()]).toEqual([id]);
});
