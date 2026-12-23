// Usage: node bench/research/arithmetic/contacts.ts
// What the contact points on the table read, and how much of it a point needs that does not touch.
import { SCENARIOS } from "../../scenarios.ts";
import { type Open, reference } from "./world.ts";

interface Table { readonly table: Uint32Array; readonly tableCount: number; solve(dt: number, ahead: number): void }

const rows = ["land", "wobble", "stretch", "poke", "rest"].map((name) => {
  const world: Open = reference();
  const contacts = world.contacts as unknown as Table;
  const solve = contacts.solve.bind(contacts);
  const sum = { points: 0, touching: 0, groups: 0, atWork: 0, kept: 0, nodes: 0 };
  contacts.solve = (dt, ahead) => {
    solve(dt, ahead);
    const { contactCell, tableAnchor, cells } = world.pool;
    let cell = -1, size = 0, touches = false;
    const close = () => { if (size) { sum.groups++; if (touches) sum.atWork++; } };
    for (let i = 0; i < contacts.tableCount; i++) {
      const id = contacts.table[i], isTouching = !Number.isNaN(tableAnchor[2 * id]);
      sum.points++;
      if (isTouching) sum.touching++;
      if (contactCell[id] !== cell || size === 4) {
        close();
        const before = cell;
        cell = contactCell[id];
        // Nodes of this group that the last one had too.
        const last = before < 0 ? [] : [...cells.subarray(8 * before, 8 * before + 8)];
        sum.nodes += 8;
        sum.kept += last.filter((n) => cells.subarray(8 * cell, 8 * cell + 8).includes(n)).length;
        size = 0;
        touches = false;
      }
      size++;
      touches ||= isTouching;
    }
    close();
  };
  const scene = SCENARIOS.find((s) => s.name === name)!;
  scene.setUp(world);
  let steps = 0;
  for (let f = 0; f < scene.frames; f++) {
    scene.act?.(world, f);
    world.step(1 / 60);
    steps += 12;
  }
  const share = (a: number, b: number) => `${((100 * a) / b).toFixed(0)}%`;
  return {
    scene: name, "points per substep": Math.round(sum.points / steps), "of them touching": share(sum.touching, sum.points),
    "points per group": +(sum.points / sum.groups).toFixed(2), "groups with a touching point": share(sum.atWork, sum.groups), "nodes the last group had": share(sum.kept, sum.nodes),
  };
});
console.table(rows);
