// Usage: node native/tools/levels.ts
// How much parallelism the sequential sweep hides: the levels of its dependency graph, and how well they fill lanes.
import type { BodyShape } from "../../src/core/types.ts";
import { createMould, createNugget, cutBody } from "../../src/geometry/index.ts";
import { createPhysics } from "../../src/physics/index.ts";

function levelSizes({ cells, nodeRest }: BodyShape["lattice"]): number[] {
  const last = new Int32Array(nodeRest.length / 3).fill(-1);
  const sizes: number[] = [];
  for (let c = 0; c < cells.length; c += 8) {
    let level = 0;
    for (let k = 0; k < 8; k++) level = Math.max(level, last[cells[c + k]] + 1);
    for (let k = 0; k < 8; k++) last[cells[c + k]] = level;
    sizes[level] = (sizes[level] ?? 0) + 1;
  }
  return sizes;
}

const rows: Record<string, Record<string, number>> = {};
function report(name: string, shape: BodyShape): void {
  const sizes = levelSizes(shape.lattice);
  const cells = shape.lattice.fill.length;
  const fill = (lanes: number) => +(cells / (lanes * sizes.reduce((s, n) => s + Math.ceil(n / lanes), 0))).toFixed(3);
  rows[name] = {
    cells, vertices: shape.embedding.cell.length, levels: sizes.length, mean: +(cells / sizes.length).toFixed(1),
    widest: Math.max(...sizes), "filled x2": fill(2), "filled x4": fill(4), "filled x8": fill(8),
  };
}

for (const id of ["pudding", "cube", "ring", "heart", "star", "dome", "bear"] as const) report(id, createMould(id));
report("nugget", createNugget(0.3));

const physics = createPhysics();
physics.addBody(createMould("pudding"), [0, 0, 0]);
for (const [i, angle] of [0, 1.57, 0.8, 2.3].entries()) {
  for (const body of [...physics.bodies.values()]) {
    const cut = cutBody(body, { origin: [0.1, 0.5, 0], normal: [Math.cos(angle), 0, Math.sin(angle)], roughness: 0, seed: 1 });
    if (cut) physics.splitBody(body.id, cut, false);
  }
  const all = [...physics.bodies.values()].sort((a, b) => b.shape.lattice.fill.length - a.shape.lattice.fill.length);
  report(`after ${i + 1} cuts, largest`, all[0].shape);
  report(`after ${i + 1} cuts, smallest`, all.at(-1)!.shape);
}
console.table(rows);
