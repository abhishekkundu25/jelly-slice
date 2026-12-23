import { expect, test } from "vitest";
import { createPhysics } from "../src/physics/index.ts";
import { mould } from "../bench/scenarios.ts";

// Without the true slope of the fold force in the divisor, each of these gained energy after landing and blew up.
test.each([["bear", 1, 1], ["heart", 1, 2], ["heart", 0.8, 2], ["pudding", 0.8, 2], ["bunny", 0.95, 2], ["duck", 0.95, 2], ["octopus", 0.95, 2]] as const)("%s of firmness %s does not blow up, %s dropped", (id, firmness, count) => {
  const physics = createPhysics();
  Object.assign(physics.material, { firmness, damping: 0.25 });
  for (let i = 0; i < count; i++) physics.addBody(mould(id), [0, count === 1 ? 2 : 0.02 + 2 * i, 0]);
  let highest = 0;
  for (let frame = 0; frame < 120; frame++) {
    physics.step(1 / 60);
    if (frame > 30) for (const { position } of physics.bodies.values()) for (let i = 1; i < position.length; i += 3) highest = Math.max(highest, position[i]!);
  }
  expect(highest).toBeLessThan(4);
});
