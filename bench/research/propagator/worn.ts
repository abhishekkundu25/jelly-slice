// Usage: node bench/research/propagator/worn.ts [mould]
// A jelly that is hit again and again without being put back stands on a foot that slipped. How well does the reduced
// model track it, trained on fresh jellies or on worn ones, with and without the two corrections of Fast.correct()?
import type { MouldId } from "../../../src/core/types.ts";
import { awake, collect, DEFAULTS, Fast, randomKick, stand, train } from "./reduced.ts";
import { gap, kick, load, random } from "./world.ts";

const id = (process.argv[2] ?? "pudding") as MouldId;
const HITS = 60, FRAMES = 60;
const on = stand(id), { world, start } = on;
const placed = new Float64Array(start.x.length);
const table: { [name: string]: { [column: string]: string } } = {};
const quantile = (a: number[], q: number) => a.slice().sort((p, r) => p - r)[Math.floor(q * a.length)];

for (const row of [1, 6]) {
  const options = { ...DEFAULTS, row };
  const fast = new Fast(train(on, options, collect(on, options)));
  for (const corrected of [false, true]) for (const wait of [2, 6, 12, 20]) {
    const next = random(9001), errors: number[] = [];
    load(world, start);
    for (let hit = 0; hit < HITS; hit++) {
      kick(world, randomKick(on, next, 10));
      fast.forget();
      let worst = 0;
      for (let f = 1; f <= FRAMES; f++) {
        awake(world);
        if (f > wait) fast.step();
        else fast.watch(world, start);
        if (f === wait && corrected) fast.correct(world);
        if (f < wait) continue;
        fast.place(placed);
        worst = Math.max(worst, gap(placed, world.pool.x));
      }
      errors.push(worst);
    }
    table[`trained on ${row === 1 ? "fresh" : "worn"} jellies, ${corrected ? "corrected" : "plain"}, from frame ${wait}`] = {
      median: quantile(errors, 0.5).toFixed(4), p90: quantile(errors, 0.9).toFixed(4), "< 0.004": `${Math.round((100 * errors.filter((e) => e < 0.004).length) / HITS)}%`,
    };
  }
}
console.log(`${id}: largest node error up to frame ${FRAMES} after each of ${HITS} hits in a row`);
console.table(table);
