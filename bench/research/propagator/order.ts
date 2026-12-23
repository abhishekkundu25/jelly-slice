// Usage: node bench/research/propagator/order.ts
// The same solver on the same jelly, with the cells listed in another order. Nothing else differs.
import type { BodyShape } from "../../../src/core/types.ts";
import { FRAME, gap, mould, only, type Open, random, reference, SCENARIOS } from "./world.ts";

function reordered(shape: BodyShape, order: number[]): BodyShape {
  const { lattice, embedding } = shape;
  const place = new Uint32Array(order.length);
  order.forEach((cell, at) => (place[cell] = at));
  return {
    ...shape,
    lattice: {
      ...lattice,
      cells: Uint32Array.from(order.flatMap((c) => [...lattice.cells.subarray(8 * c, 8 * c + 8)])),
      fill: Float32Array.from(order, (c) => lattice.fill[c]),
    },
    embedding: { ...embedding, cell: embedding.cell.map((c) => place[c]) },
  };
}

/** Eight colours: cells of one colour share no node, as a parallel solver would have it. */
function colours(shape: BodyShape): number[] {
  const { nodeRest, cells, cellSize } = shape.lattice;
  const colour = (c: number) => [0, 1, 2].reduce((sum, k) => sum + ((Math.round(nodeRest[3 * cells[8 * c] + k] / cellSize) & 1) << k), 0);
  return [...shape.lattice.fill.keys()].sort((a, b) => colour(a) - colour(b) || a - b);
}

function shuffled(count: number): number[] {
  const next = random(5);
  const order = [...Array(count).keys()];
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

const table: Record<string, Record<string, string>> = {};
for (const [name, id] of [["land", "pudding"], ["wobble", "pudding"], ["stretch", "cube"], ["poke", "dome"]] as const) {
  const scene = SCENARIOS.find((s) => s.name === name)!;
  const shape = mould(id);
  const play = (order: number[]) => {
    const world: Open = reference();
    const add = world.addBody.bind(world);
    world.addBody = (_, offset, velocity) => add(reordered(shape, order), offset, velocity);
    scene.setUp(world);
    return Array.from({ length: scene.frames }, (_, f) => {
      scene.act?.(world, f);
      only(world).quietTime = 0;
      world.step(FRAME);
      return world.pool.x.slice();
    });
  };
  const count = shape.lattice.fill.length;
  const natural = [...Array(count).keys()];
  const truth = play(natural);
  const error = (order: number[]) => Math.max(...play(order).map((x, f) => gap(x, truth[f]))).toFixed(4);
  table[name] = { "same order": error(natural), reversed: error([...natural].reverse()), "eight colours": error(colours(shape)), shuffled: error(shuffled(count)) };
}
console.log("Largest node error against the reference, by order of the sweep");
console.table(table);
