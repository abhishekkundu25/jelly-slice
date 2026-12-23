import * as THREE from "three";
import { expect, test, vi } from "vitest";
import { Lab } from "../src/app/lab.ts";
import { View } from "../src/app/view.ts";
import type { MouldId } from "../src/core/types.ts";
import { FLAVOURS } from "../src/render/index.ts";

const FRAME = 1 / 60;

/** Pulls until the jelly tears. Returns the visible surface after every frame. */
function pull(mould: MouldId, cutAtOnce: boolean): { pieces: number; surfaces: Buffer }[] {
  let state = 99;
  const random = vi.spyOn(Math, "random").mockImplementation(() => (state = (state * 48271) % 2147483647) / 2147483647);
  const silent = new Proxy({}, { get: () => () => {} }) as never;
  const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
  const lab = new Lab(silent, silent, new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas));
  lab.reset(mould, Object.values(FLAVOURS)[0]!);
  const frames: { pieces: number; surfaces: Buffer }[] = [];
  const step = () => {
    lab.begin();
    lab.step(FRAME, true);
    // This is how it was before cuts could wait for the next frame.
    if (cutAtOnce) lab.begin();
    const surfaces = [...lab.pieces.values()].map(({ surface }) => Buffer.from(surface.position.slice().buffer));
    frames.push({ pieces: lab.pieces.size, surfaces: Buffer.concat(surfaces) });
  };
  for (let f = 0; f < 60; f++) step();
  for (const side of [1, -1]) {
    const hit = lab.physics.raycast([3 * side, 0.7, 0], [-side, 0, 0])!;
    const grab = lab.physics.grab(hit.bodyId, hit.point, 0.42);
    for (let f = 1; f <= 60; f++) {
      lab.physics.moveGrab(grab, [hit.point[0] + 0.05 * side * f, hit.point[1] + 0.03 * f, hit.point[2]]);
      step();
    }
    lab.physics.releaseGrab(grab);
    for (let f = 0; f < 20; f++) step();
  }
  random.mockRestore();
  return frames;
}

test.each(["pudding", "dome"] as const)("a %s that is cut at the start of the next frame tears the same", (mould) => {
  const late = pull(mould, false), atOnce = pull(mould, true);
  expect(late.at(-1)!.pieces).toBeGreaterThan(1);
  let waiting = 0;
  late.forEach((frame, f) => {
    // Only the frame of the tear itself still has the whole piece, in the same place as its parts.
    if (frame.pieces !== atOnce[f]!.pieces) waiting++;
    else expect(frame.surfaces.equals(atOnce[f]!.surfaces), `frame ${f}`).toBe(true);
  });
  expect(waiting).toBeGreaterThan(0);
  expect(waiting).toBeLessThan(6);
});
