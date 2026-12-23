// Usage: node bench/research/propagator/leap-tune.ts
// Part 1: designs and their limits on the clamped test bed. Part 2: choice of the two thresholds of the gate, on scenes
// made for this purpose only.
import { clamped, restore, sweep, TAU } from "./clamped.ts";
import { design, growth, type Leap, leaping } from "./leap.ts";
import { FRAME, gap, type Kick, kick, mould, only, type Open, reference } from "./world.ts";

const designs: Record<string, Leap> = {};
for (const [inner, skip, order] of [[5, 1, 3], [3, 1, 3], [2, 1, 2], [5, 2, 3], [4, 2, 3], [6, 3, 3], [8, 4, 3], [5, 3, 2], [6, 4, 2], [7, 5, 2], [8, 7, 2]]) {
  designs[`${inner}+${skip}, order ${order}`] = design(inner, skip, order);
}
const table: { [name: string]: { [column: string]: string } } = {};
const beds = (["pudding", "dome"] as const).map((id) => ({ id, jelly: clamped(id) }));
for (const [name, leap] of Object.entries(designs)) {
  const { inner, skip, position, move } = leap;
  const line: { [column: string]: string } = {
    "sweeps saved": `${Math.round((100 * skip) / (inner + skip))}%`, "worst growth": growth(leap).toFixed(4),
    "sum of |weights|": position.reduce((s, w) => s + Math.abs(w), 0).toFixed(1),
  };
  for (const { id, jelly } of beds) {
    const { x, v, creep } = jelly.pool;
    const k: Kick = { center: [0, 1.4, 0], radius: 1.6, velocity: [9, 0, 3] };
    restore(jelly, [k]);
    const truth = Array.from({ length: 720 }, () => {
      sweep(jelly, TAU);
      return x.slice();
    });
    restore(jelly, [k]);
    let worst = 0;
    for (let s = 0; s + inner + skip <= 720 && worst < 5; s += inner + skip) {
      const past = [x.map((value, o) => value - TAU * v[o]), x.slice()];
      let old = creep.slice();
      for (let j = 0; j < inner; j++) {
        old = creep.slice();
        sweep(jelly, TAU);
        past.push(x.slice());
      }
      for (let o = 0; o < x.length; o++) {
        x[o] = past.reduce((sum, p, i) => sum + position[i] * p[o], 0);
        v[o] = past.reduce((sum, p, i) => sum + move[i] * p[o], 0) / TAU;
      }
      for (let i = 0; i < creep.length; i++) creep[i] += skip * (creep[i] - old[i]);
      const e = gap(x, truth[s + inner + skip - 1]);
      worst = Number.isFinite(e) ? Math.max(worst, e) : Infinity;
    }
    line[`${id}, kick 9`] = worst < 5 ? worst.toFixed(4) : "unstable";
  }
  table[name] = line;
}
console.log("Foot nailed down: largest node error");
console.table(table);

const scenes: { name: string; frames: number; run: (world: Open, f: number) => void }[] = [
  { name: "cube dropped and hit", frames: 150, run: (w, f) => {
    if (f === 0) w.addBody(mould("cube"), [0, 0.35, 0]);
    if (f === 70) kick(w, { center: [0.5, 1.2, 0.2], radius: 1, velocity: [-6, 1, 2] });
  } },
  { name: "dome hit twice", frames: 150, run: (w, f) => {
    if (f === 0) w.addBody(mould("dome"), [0, 0.01, 0]);
    if (f === 40 || f === 75) kick(w, { center: [0.3, 0.9, 0], radius: 1.2, velocity: [f === 40 ? 8 : -5, 3, 4] });
  } },
  { name: "pudding pulled", frames: 150, run: (w, f) => {
    if (f === 0) w.addBody(mould("pudding"), [0, 0.01, 0]);
    if (f === 40) w.grab(only(w).id, [0.5, 1, 0], 0.4);
    if (f > 40 && f < 90) w.moveGrab(1, [0.5 + 0.006 * (f - 40), 1 + 0.003 * (f - 40), 0]);
    if (f === 100) w.releaseGrab(1);
  } },
];
const play = (scene: (typeof scenes)[number], world: Open) => Array.from({ length: scene.frames }, (_, f) => {
  scene.run(world, f);
  world.step(FRAME);
  return world.pool.x.slice();
});
const second: { [name: string]: { [column: string]: string } } = {};
for (const [inner, skip] of [[3, 1], [4, 2]]) {
  const leap = design(inner, skip, 3);
  for (const tolerance of [1e-3, 1e-4, 3e-5]) {
    for (const changes of [1e9, 4, 1]) {
      const line: { [column: string]: string } = {};
      for (const scene of scenes) {
        const truth = play(scene, reference());
        const world = reference(), tally = leaping(world, leap, tolerance, changes);
        const track = play(scene, world);
        const worst = Math.max(...track.map((x, f) => gap(x, truth[f])));
        line[scene.name] = `${worst < 5 ? worst.toFixed(4) : "unstable"} at ${((tally.real + tally.skipped) / tally.real).toFixed(2)}x`;
      }
      second[`${inner}+${skip}, tolerance ${tolerance}, changes ${changes === 1e9 ? "any" : changes}`] = line;
    }
  }
}
console.log("Real contacts: largest node error, and substeps per real substep");
console.table(second);
