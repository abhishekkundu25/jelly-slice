// Usage: node bench/research/renormalise/check.ts
// With the cells, step and constants of the reference, the solver of this folder must be the reference to the last bit.
import { SCENARIOS } from "../../scenarios.ts";
import { createPhysics as createReference } from "../../reference/physics/index.ts";
import { FRAME } from "./scenes.ts";
import { createPhysics } from "./solver/index.ts";

for (const scene of SCENARIOS) {
  const worlds = [createReference(), createPhysics()];
  for (const world of worlds) scene.setUp(world);
  let differs = -1;
  for (let f = 0; f < scene.frames && differs < 0; f++) {
    const [a, b] = worlds.map((world) => {
      scene.act?.(world, f);
      world.step(FRAME);
      return (world as unknown as { pool: { x: Float64Array } }).pool.x;
    });
    if (a.length !== b.length || a.some((x, i) => x !== b[i])) differs = f;
  }
  console.log(scene.name.padEnd(10), differs < 0 ? "exact" : `differs from frame ${differs}`);
  if (differs >= 0) process.exitCode = 1;
}
