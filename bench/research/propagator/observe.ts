// Usage: node bench/research/propagator/observe.ts
// How far the jelly moves in each one-body scene, and what its foot does meanwhile.
import { FRAME, gap, only, reference, SCENARIOS } from "./world.ts";

for (const name of ["land", "wobble", "stretch", "poke"]) {
  const scene = SCENARIOS.find((s) => s.name === name)!;
  const world = reference();
  scene.setUp(world);
  const body = only(world);
  const track: Float64Array[] = [];
  const lines: string[] = [];
  for (let f = 0; f < scene.frames; f++) {
    scene.act?.(world, f);
    world.step(FRAME);
    const { pool } = world;
    track.push(pool.x.slice());
    let stuck = 0;
    for (const g of pool.tableGrip) if (g > 0) stuck++;
    if (f % 10 === 9) lines.push(`${f}: speed ${body.topSpeed.toFixed(2)} stuck ${stuck} seal ${body.seal.toFixed(2)}${body.asleep ? " asleep" : ""}`);
  }
  const last = track[track.length - 1];
  console.log(`\n${name}: ${body.nodeCount} nodes, ${body.cellCount} cells, ${body.contacts.length} contact points`);
  lines.forEach((line, i) => console.log(line, "from last", gap(track[10 * i + 9], last).toFixed(4)));
}
