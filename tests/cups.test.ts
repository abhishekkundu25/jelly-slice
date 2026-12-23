import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { Lab } from "../src/app/lab.ts";
import { View } from "../src/app/view.ts";
import type { MouldId } from "../src/core/types.ts";
import { CORES, coreField } from "../src/geometry/core.ts";
import { MOULD_FIELDS } from "../src/geometry/fields.ts";
import { MOST } from "../src/liquid/loose.ts";
import { pointsIn, toRest } from "../src/liquid/pocket.ts";
import { FLAVOURS, LIQUIDS } from "../src/render/index.ts";

const FRAME = 1 / 60;
const MOULDS = (Object.keys(CORES) as MouldId[]).filter((id) => CORES[id].length > 0);
const NAMES = LIQUIDS.map(({ id }) => id);

/** A jelly at rest that was just cut level at a height. */
function cutLevel(mould: MouldId, liquid: number, height: number) {
  const silent = new Proxy({}, { get: () => () => {} }) as never;
  const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
  const lab = new Lab(silent, silent, new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas));
  Object.assign(lab.physics.material, { firmness: 0.415, damping: 0.247 });
  lab.fill(LIQUIDS[liquid]!);
  lab.reset(mould, FLAVOURS[0]!);
  for (let i = 0; i < 90; i++) lab.step(FRAME, false);
  const [whole] = lab.pieces.keys();
  const ids = lab.cut(whole!, { origin: [0, height, 0], normal: [0, 1, 0], roughness: 0, seed: 1 }, false).map(({ state }) => state.id);
  const tops = ids.filter((id) => lab.centre(id).y > height), cups = ids.filter((id) => !tops.includes(id));
  const within = () => cups.reduce((sum, id) => sum + lab.liquids.volumeIn(id), 0);
  return { lab, tops, cups, within };
}

/** How many particles are in the jelly of a piece, neither in its pocket nor near its surface, and how many are under the table. */
function lost({ liquids: { loose }, pieces }: Lab, poseOf: (id: number) => Parameters<typeof toRest>[0] | undefined): number {
  const p = new THREE.Vector3();
  let count = 0;
  for (let i = 0; i < 3 * loose.count; i += 3) {
    const [x, y, z] = loose.place.subarray(i, i + 3) as unknown as [number, number, number];
    const isIn = [...pieces].some(([id, { mould, sides }]) => {
      const pose = poseOf(id);
      if (!pose || !sides) return false;
      toRest(pose, x, y, z, p);
      return MOULD_FIELDS[mould].field(p.x, p.y, p.z) < -0.05 && coreField(CORES[mould])(p.x, p.y, p.z) > 0.03 && sides.every(({ normal, reach }) => normal.dot(p) < reach - 0.05);
    });
    if (isIn || y < -0.03) count++;
  }
  return count;
}

describe.each(MOULDS)("a %s cut level", (mould) => {
  const heights = [...pointsIn(mould)].filter((_, i) => i % 3 === 1).sort((a, b) => a - b);
  const low = heights[0]!, high = heights.at(-1)!;

  test.each([0.35, 0.6, 0.8])("at %f of its pocket is a cup that keeps what fits into it when a hand takes the top away", (part) => {
    const height = low + part * (high - low);
    for (const [liquid, name] of NAMES.entries()) {
      const { lab, tops, within } = cutLevel(mould, liquid, height), { liquids } = lab, all = liquids.volume;
      const poseOf = (id: number) => liquids.viewOf(id)?.pose;
      // Below the level a cut leaves a cup that is full to the rim.
      const before = within();
      for (let i = 0; i < 45; i++) {
        for (const id of tops) {
          const { velocity } = lab.pieces.get(id)!.state;
          for (let k = 0; k < velocity.length; k += 3) velocity[k] = 2.5, velocity[k + 1] = 3, velocity[k + 2] = 0;
        }
        lab.step(FRAME, false);
        expect(lost(lab, poseOf), `${name}, step ${i}`).toBeLessThan(5);
      }
      expect(liquids.volume, name).toBeCloseTo(all, 6);
      for (const id of tops) lab.remove(id);
      for (let i = 0; i < 45; i++) lab.step(FRAME, false);
      expect(within(), name).toBeGreaterThan(0.94 * before);
      // A layer on top of a full one may stand a little above the rim.
      expect(within(), name).toBeLessThan(before < 0.97 * all ? 1.02 * before + 0.02 : 1.0001 * all);
      expect(lost(lab, poseOf), name).toBe(0);
    }
  }, 60_000);
});

test.each(NAMES.map((name, liquid) => [name, liquid] as const))("a cup of %s stays nearly full when its top is pushed off and falls against it", (_, liquid) => {
  const { lab, tops, within } = cutLevel("cube", liquid, 0.75), before = within();
  for (let i = 0; i < 180; i++) {
    if (i < 14) for (const id of tops) lab.push(id, new THREE.Vector3(0.8, i < 6 ? 1.6 : 0, 0));
    lab.step(FRAME, false);
  }
  expect(within()).toBeGreaterThan(0.94 * before);
});

test.each(NAMES.map((name, liquid) => [name, liquid] as const))("a cup with more %s in it than fits runs over the rim, not through the jelly", (_, liquid) => {
  const { lab, tops, cups, within } = cutLevel("cube", liquid, 0.75), { liquids } = lab, full = within();
  for (const id of tops) lab.remove(id);
  // As when a lot has poured in at once.
  const held = (liquids as unknown as { held: Map<number, { pocket: { volume: number } }> }).held.get(cups[0]!)!;
  held.pocket.volume = 1.235 * full;
  let most = 0, through = 0;
  for (let i = 0; i < 180; i++) {
    lab.step(FRAME, false);
    most = Math.max(most, liquids.loose.count);
    through = Math.max(through, lost(lab, (id) => liquids.viewOf(id)?.pose));
  }
  expect(liquids.volume).toBeCloseTo(1.235 * full, 6);
  expect(most).toBeLessThan(MOST - 300);
  expect(through).toBeLessThan(5);
  expect(within()).toBeGreaterThan(0.85 * full);
  expect(within()).toBeLessThan(1.04 * full);
});
