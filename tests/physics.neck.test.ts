import { expect, test } from "vitest";
import type { MouldId, TearEvent } from "../src/core/types.ts";
import { createMould } from "../src/geometry/index.ts";
import { createPhysics } from "../src/physics/index.ts";
import { createPhysics as createReference } from "../bench/reference/physics/index.ts";
import type { Physics } from "../src/core/types.ts";

/** Pulls at several places of a mould until it gives way. */
function tearsOf(world: Physics, mould: MouldId): TearEvent[] {
  const found: TearEvent[] = [];
  world.material.tearStretch = 1.5;
  const { id } = world.addBody(createMould(mould), [0, 0.05, 0]);
  for (let f = 0; f < 30; f++) world.step(1 / 60);
  for (let pull = 0; pull < 6; pull++) {
    const angle = 1.7 * pull;
    const hit = world.raycast([3 * Math.cos(angle), 0.6, 3 * Math.sin(angle)], [-Math.cos(angle), -0.05, -Math.sin(angle)]);
    if (!hit) continue;
    const [x, y, z] = hit.point;
    const grab = world.grab(id, hit.point, 0.42);
    for (let f = 1; f <= 40; f++) {
      world.moveGrab(grab, [x + (0.04 + 0.01 * (pull % 3)) * f * Math.cos(angle), y + 0.01 * pull * f, z + (0.04 + 0.01 * (pull % 3)) * f * Math.sin(angle)]);
      world.step(1 / 60);
      found.push(...world.drainTears());
    }
    world.releaseGrab(grab);
    for (let f = 0; f < 30; f++) world.step(1 / 60);
  }
  return found;
}

test.each(["pudding", "cube", "ring", "heart", "star", "dome"] as const)("a %s tears where the reference does", (mould) => {
  const tears = tearsOf(createPhysics(), mould);
  expect(tears.length).toBeGreaterThan(1);
  expect(tears).toEqual(tearsOf(createReference(), mould));
});
