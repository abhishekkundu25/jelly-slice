// Usage: node bench/research/propagator/learned.ts [mould ...]
// How well does the reduced model track the reference on kicks it was not trained with?
import type { MouldId } from "../../../src/core/types.ts";
import { awake, collect, DEFAULTS, Fast, type Options, randomKick, stand, train } from "./reduced.ts";
import { gap, kick, load, random } from "./world.ts";

const moulds = (process.argv.length > 2 ? process.argv.slice(2) : ["pudding", "cube"]) as MouldId[];
const TESTS = 40, FRAMES = 60;
const middle = (a: number[]) => a.slice().sort((p, q) => p - q)[a.length >> 1];
const high = (a: number[]) => a.slice().sort((p, q) => p - q)[Math.floor(0.9 * a.length)];

for (const id of moulds) {
  const on = stand(id);
  const record = collect(on, { ...DEFAULTS, modes: 200 });
  const table: { [name: string]: { [column: string]: string | number } } = {};
  const sets: Partial<Options>[] = [
    { modes: 16, products: 0 }, { modes: 32, products: 0 }, { modes: 64, products: 0 }, { modes: 128, products: 0 },
    { modes: 64, products: 16 }, { modes: 128, products: 16 }, { modes: 200, products: 16 },
  ];
  for (const set of sets) {
    const model = train(on, { ...DEFAULTS, ...set }, record);
    const fast = new Fast(model), placed = new Float32Array(on.start.x.length);
    const line: { [column: string]: string | number } = {};
    for (const wait of [1, 6, 12]) {
      const next = random(99);
      const errors: number[] = [], own: number[] = [], sizes: number[] = [];
      for (let t = 0; t < TESTS; t++) {
        load(on.world, on.start);
        kick(on.world, randomKick(on, next, 10));
        let worst = 0, most = 0, first = 0;
        for (let f = 1; f <= FRAMES; f++) {
          awake(on.world);
          most = Math.max(most, gap(on.world.pool.x, on.start.x));
          if (f < wait) continue;
          if (f === wait) fast.read(on.world, on.start);
          else fast.step();
          fast.place(placed);
          const e = gap(placed, on.world.pool.x);
          if (f === wait) first = e;
          worst = Math.max(worst, e);
        }
        errors.push(worst);
        own.push(first);
        sizes.push(most);
      }
      line[`from frame ${wait}: median`] = middle(errors).toFixed(4);
      line[`p90 (${wait})`] = high(errors).toFixed(4);
      line[`< 0.004 (${wait})`] = `${Math.round((100 * errors.filter((e) => e < 0.004).length) / TESTS)}%`;
      if (wait === 6) line["at take-over (6)"] = middle(own).toFixed(4);
      if (wait === 1) line["largest motion"] = middle(sizes).toFixed(3);
    }
    table[`${model.options.modes} modes, ${model.options.products ? `products of ${model.options.products}` : "linear"}`] = line;
  }
  console.log(`\n${id}: largest node error over ${FRAMES} frames after ${TESTS} unseen kicks`);
  console.table(table);
}
