// Usage: node bench/research/renormalise/run.ts
// Kill test: can a jelly on a coarser lattice, with a refitted material and step, move like the reference on the fine one?
// Compared on the vertices of the visible surface, which are the same for every lattice.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BodyState, MouldId, Physics } from "../../../src/core/types.ts";
import { createMould } from "../../../src/geometry/index.ts";
import { takeTurn } from "../../lock.ts";
import { deformSurface } from "../../reference/deform.ts";

/** A copy of the reference whose constants can be set. */
const COPY = join(import.meta.dirname, "../../../.builds/renormalise");
rmSync(COPY, { recursive: true, force: true });
mkdirSync(COPY, { recursive: true });
cpSync(join(import.meta.dirname, "../../reference/physics"), COPY, { recursive: true });
const edit = (file: string, from: string | RegExp, to: string) => {
  const path = join(COPY, file), text = readFileSync(path, "utf8"), next = text.replace(from, to);
  if (next === text) throw new Error(`Nothing to replace in ${file}: ${from}`);
  writeFileSync(path, next);
};
for (const file of ["body.ts", "contacts.ts", "grabs.ts", "index.ts", "material.ts", "pool.ts", "surface.ts", "tearing.ts", "welds.ts", "elasticity.ts", "raycast.ts"])
  writeFileSync(join(COPY, file), readFileSync(join(COPY, file), "utf8").replaceAll("../../../src/core/types.ts", join(import.meta.dirname, "../../../src/core/types.ts")));
writeFileSync(join(COPY, "knobs.ts"), "export const knobs = { shear: 1, bulk: 1, viscosity: 1, slow: 1, bending: 1 };\nexport const plan = { rate: 720, span: 6, reversed: false };\n");
edit("material.ts", 'import type { Material }', 'import { knobs } from "./knobs.ts";\nimport type { Material }');
edit("material.ts", /(out\.viscosity = .*;)/, "$1\n  out.shear *= knobs.shear;\n  out.bulk *= knobs.bulk;\n  out.slow *= knobs.slow;\n  out.viscosity *= knobs.viscosity;");
edit("elasticity.ts", 'import type { Pool }', 'import { knobs } from "./knobs.ts";\nimport type { Pool }');
edit("elasticity.ts", "BENDING + unfold", "BENDING * knobs.bending + unfold");
edit("elasticity.ts", 'import { knobs }', 'import { knobs, plan }');
edit("elasticity.ts", "for (let cell = start; cell < end; cell++) {\n    const c = cell * 8;", "for (let at = start; at < end; at++) {\n    const cell = plan.reversed ? start + end - 1 - at : at;\n    const c = cell * 8;");
edit("index.ts", "const SUBSTEP = 1 / 720;\n", "");
edit("index.ts", /const SPAN = 6;\n/, "");
edit("index.ts", /\bSUBSTEP\b/g, "(1 / plan.rate)");
edit("index.ts", /\bSPAN\b/g, "plan.span");
edit("index.ts", 'import { Pool }', 'import { plan } from "./knobs.ts";\nimport { Pool }');
const { createPhysics } = (await import(join(COPY, "index.ts"))) as { createPhysics(): Physics };
const { knobs, plan } = (await import(join(COPY, "knobs.ts"))) as {
  knobs: Record<string, number>; plan: { rate: number; span: number; reversed: boolean };
};

const CELL = 0.17;
interface Script { name: string; mould: MouldId; height: number; frames: number; kicks: Record<number, readonly [number, number, number]> }
const FIT: Script = { name: "fit: pudding", mould: "pudding", height: 0.3, frames: 150, kicks: { 60: [6, 0, 2] } };
const TESTS: Script[] = [
  { name: "pudding, other kick", mould: "pudding", height: 0.1, frames: 150, kicks: { 40: [-3, 2, 8] } },
  { name: "pudding, hard kick", mould: "pudding", height: 0.6, frames: 150, kicks: { 60: [16, 2, 5] } },
  { name: "dome", mould: "dome", height: 0.4, frames: 150, kicks: { 60: [6, 0, -3] } },
  { name: "dome, hard kick", mould: "dome", height: 0.4, frames: 150, kicks: { 60: [15, 0, -6] } },
  { name: "heart", mould: "heart", height: 0.3, frames: 150, kicks: { 60: [4, 3, 4] } },
];

function play(script: Script, factor: number): Float32Array[] {
  const physics = createPhysics();
  const body: BodyState = physics.addBody(createMould(script.mould, CELL * factor), [0, script.height, 0]);
  const size = body.shape.surface.rest.length;
  const track: Float32Array[] = [];
  for (let f = 0; f < script.frames; f++) {
    const kick = script.kicks[f];
    if (kick) physics.impulse([0, 1.2, 0], 1.5, kick);
    physics.step(1 / 60);
    const surface = { position: new Float32Array(size), normal: new Float32Array(size) };
    deformSurface(body.shape, body.position, surface);
    track.push(surface.position);
  }
  return track;
}

function distance(a: Float32Array[], b: Float32Array[]) {
  let sum = 0, count = 0, worst = 0, moved = 0;
  for (let f = 0; f < a.length; f++)
    for (let o = 0; o < a[f].length; o += 3 * 7) {
      const d = (a[f][o] - b[f][o]) ** 2 + (a[f][o + 1] - b[f][o + 1]) ** 2 + (a[f][o + 2] - b[f][o + 2]) ** 2;
      const end = a.length - 1;
      moved = Math.max(moved, Math.hypot(a[f][o] - a[end][o], a[f][o + 2] - a[end][o + 2]));
      sum += d; count++; worst = Math.max(worst, d);
    }
  return { rms: Math.sqrt(sum / count), max: Math.sqrt(worst), motion: moved };
}

const set = (values: number[]) => Object.keys(knobs).forEach((k, i) => (knobs[k] = Math.exp(values[i] ?? 0)));

/** Coordinate search in the logarithm of the five constants. */
function fit(truth: Float32Array[], factor: number): number[] {
  const cost = (v: number[]) => (set(v), distance(truth, play(FIT, factor)).rms);
  let best = [0, 0, 0, 0, 0], least = cost(best);
  for (let size = 0.4; size > 0.02; size /= 2)
    for (let again = true, n = 0; again && n < 4; n++) {
      again = false;
      for (let k = 0; k < best.length; k++)
        for (const sign of [1, -1]) {
          const next = best.slice();
          next[k] += sign * size;
          const c = cost(next);
          if (c < least) (least = c), (best = next), (again = true);
        }
    }
  return best;
}

const use = (rate: number, reversed = false) => Object.assign(plan, { rate, span: rate / 120, reversed });
const truth = play(FIT, 1);
const variants: { name: string; factor: number; rate: number; reversed?: boolean; fit: number[] }[] = [
  { name: "same lattice, cells in reverse order", factor: 1, rate: 720, reversed: true, fit: [] },
  { name: "same lattice, twice the substeps", factor: 1, rate: 1440, fit: [] },
];
for (const [factor, rate] of [[1.5, 720], [1.5, 480], [2, 720], [2, 360], [2.5, 720], [2.5, 360]]) {
  use(rate);
  variants.push({ name: `cells ${factor} times wider, ${rate / 60} substeps`, factor, rate, fit: fit(truth, factor) });
}
const rows: object[] = [];
for (const test of [FIT, ...TESTS]) {
  use(720);
  set([]);
  const truth = play(test, 1);
  for (const v of variants) {
    use(v.rate, v.reversed);
    set(v.fit);
    const d = distance(truth, play(test, v.factor));
    const cells = createMould(test.mould, CELL * v.factor).lattice.fill.length;
    rows.push({
      script: test.name, solver: v.name, "rms": +d.rms.toFixed(4), max: +d.max.toFixed(3), motion: +d.motion.toFixed(2),
      "less work": +((createMould(test.mould, CELL).lattice.fill.length * 720) / (cells * v.rate)).toFixed(1),
    });
  }
}
console.table(rows);
for (const v of variants) if (v.fit.length) console.log(v.name.padEnd(40), Object.keys(knobs).map((k, i) => `${k} ${Math.exp(v.fit[i]).toFixed(2)}`).join("  "));

// Is part of the difference a fixed offset? If so, the coarse jelly can be drawn with the offset of the resting shape taken off.
// And does less work mean less time? Only frames in which the jelly moves are timed.
await takeTurn();
const REST: Script = { name: "rest", mould: "pudding", height: 0.02, frames: 240, kicks: {} };
const checks: object[] = [];
const chosen = variants.filter((v) => v.factor === 1 || (v.factor === 2 && v.rate === 360));
const minus = (track: Float32Array[], offset: Float32Array) => track.map((p) => p.map((x, i) => x - offset[i]));
for (const test of [FIT, ...TESTS]) {
  const still = { ...REST, mould: test.mould };
  use(720), set([]);
  const truth = play(test, 1), resting = play(still, 1).at(-1)!;
  for (const v of chosen) {
    use(v.rate, v.reversed), set(v.fit);
    const offset = play(still, v.factor).at(-1)!.map((x, i) => x - resting[i]);
    const track = play(test, v.factor);
    const raw = distance(truth, track), fixed = distance(truth, minus(track, offset));
    checks.push({ script: test.name, solver: v.name, rms: +raw.rms.toFixed(4), max: +raw.max.toFixed(3), "rms, offset off": +fixed.rms.toFixed(4), "max, offset off": +fixed.max.toFixed(3) });
  }
}
console.table(checks);
for (const v of [{ name: "reference", factor: 1, rate: 720, fit: [] as number[] }, ...variants.filter((v) => v.factor === 2)]) {
  use(v.rate), set(v.fit);
  const physics = createPhysics();
  physics.addBody(createMould("pudding", CELL * v.factor), [0, 0.02, 0]);
  const times: number[] = [];
  for (let f = 0; f < 400; f++) {
    if (f % 25 === 0) physics.impulse([0, 1.2, 0], 1.5, [6, 0, 2]);
    const start = performance.now();
    physics.step(1 / 60);
    if (f > 100) times.push(performance.now() - start);
  }
  console.log(v.name.padEnd(40), "median ms per frame", times.sort((a, b) => a - b)[times.length >> 1].toFixed(3));
}
