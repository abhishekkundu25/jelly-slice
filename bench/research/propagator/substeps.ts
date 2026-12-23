// Usage: node bench/research/propagator/substeps.ts
// What does the reference converge to, and how far is it from there? The same solver code with other substep
// counts per frame, everything else unchanged. Twelve is the reference and must give zero.
import { type Body, FRAME, gap, only, type Open, reference, SCENARIOS } from "./world.ts";
import { solveCells } from "../../reference/physics/elasticity.ts";
import { Contacts } from "../../reference/physics/contacts.ts";
import { Grabs } from "../../reference/physics/grabs.ts";

interface Inside extends Omit<Open, "contacts"> {
  substep(remaining: number): void;
  step(dt: number): void;
  grabs: Grabs;
  contacts: Contacts;
  list: Body[];
}

/** Replaces each group of substeps so that a frame takes `count` of them, each with `sweeps` sweeps over the cells. */
export function withSubsteps(world: Open, count: number, sweeps = 1): Open {
  const inside = world as unknown as Inside;
  const dt = FRAME / count;
  let debt = 0;
  inside.substep = (remaining: number) => {
    // The reference calls this 12 times per frame. Finer steps run several at once, coarser ones skip calls.
    debt += count / 12;
    for (; debt > 1 - 1e-9; debt--) {
      one(inside, dt, remaining, sweeps);
    }
  };
  return world;
}

function one(world: Inside, dt: number, remaining: number, sweeps: number): void {
  const { pool, stiffness, list } = world;
  const { x, prev, v, invMass } = pool;
  const fall = world.gravity * dt;
  const left = Math.max(dt, remaining);
  for (let o = 0; o < x.length; o += 3) {
    prev[o] = x[o];
    prev[o + 1] = x[o + 1];
    prev[o + 2] = x[o + 2];
    if (invMass[o / 3] === 0 || list[0].asleep) continue;
    x[o] += v[o] * dt;
    x[o + 1] += (v[o + 1] - fall) * dt;
    x[o + 2] += v[o + 2] * dt;
  }
  world.grabs.solve(pool, dt, left, stiffness.shear, world.gravity);
  for (const body of list) {
    if (body.asleep) continue;
    for (let s = 0; s < sweeps; s++) solveCells(pool, body.firstCell, body.firstCell + body.cellCount, body.shape.lattice.cellSize, stiffness, dt);
  }
  world.contacts.solve(dt, left - dt);
  for (const body of list) {
    if (body.asleep) continue;
    for (let o = 0; o < x.length; o++) v[o] = (x[o] - prev[o]) / dt;
  }
}

if (process.argv[1].endsWith("substeps.ts")) {
  const table: Record<string, Record<string, string>> = {};
  for (const name of ["land", "wobble", "stretch", "poke"]) {
    const scene = SCENARIOS.find((s) => s.name === name)!;
    const play = (world: Open) => {
      scene.setUp(world);
      return Array.from({ length: scene.frames }, (_, f) => {
        scene.act?.(world, f);
        only(world).quietTime = 0;
        world.step(FRAME);
        return world.pool.x.slice();
      });
    };
    const truth = play(reference());
    table[name] = Object.fromEntries([4, 6, 8, 12, 24, 48, 96].map((count) => {
      const track = play(withSubsteps(reference(), count));
      return [`${count} per frame`, Math.max(...track.map((x, f) => gap(x, truth[f]))).toFixed(4)];
    }));
  }
  console.log("Largest node error against the reference, by substeps per frame");
  console.table(table);
}
