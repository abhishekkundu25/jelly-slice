// Usage: node bench/research/renormalise/time.ts
// Milliseconds per frame of 1/60 s on one core, for this TypeScript solver, which is not made for speed.
import { takeTurn } from "../../lock.ts";
import { adaptive, coarse, reference, type Maker } from "./lab.ts";
import { CROWDS, FRAME, LONE, type Scene } from "./scenes.ts";

await takeTurn();
const VARIANTS: Record<string, Maker> = { reference, "coarse 360": coarse(2), "coarse 720": coarse(2, 720), "always fine 480": adaptive(Infinity), adaptive: adaptive() };
const names = ["wobble", "quick tug", "pile", "smash", "small pieces"];
const rows: Record<string, Record<string, string>> = {};
for (const scene of names.map((name) => [...LONE, ...CROWDS].find((s) => s.name === name)!)) {
  const row: Record<string, string> = {};
  let base = 0;
  for (const [name, make] of Object.entries(VARIANTS)) {
    run(scene, make);
    const best = Math.min(...Array.from({ length: 5 }, () => run(scene, make)));
    base ||= best;
    row[name] = `${best.toFixed(3)} (${(base / best).toFixed(1)}x)`;
  }
  rows[scene.name] = row;
}
console.table(rows);

/** Mean time of a frame while something moves. */
function run(scene: Scene, make: Maker): number {
  const engine = make(), play = scene.start(engine);
  let spent = 0;
  for (let frame = 0; frame < 90; frame++) {
    play.act?.(frame);
    const start = performance.now();
    engine.physics.step(FRAME);
    spent += performance.now() - start;
  }
  return spent / 90;
}
