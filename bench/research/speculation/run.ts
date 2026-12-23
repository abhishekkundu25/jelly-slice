// Usage: node bench/research/speculation/run.ts
// Idea B: compute the untouched future ahead of time, show it by copying, and roll back when an input arrives.
import type { Physics } from "../../../src/core/types.ts";
import { createPhysics } from "../../reference/physics/index.ts";
import { takeTurn } from "../../lock.ts";
import { FRAME, SCENARIOS } from "../../scenarios.ts";

/** Copies everything the solver can change. Shapes are immutable and stay shared. */
function checkpoint<T>(root: T): T {
  const seen = new Map<object, unknown>();
  const copy = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    if (seen.has(value)) return seen.get(value);
    if (ArrayBuffer.isView(value)) {
      const twin = (value as Float64Array).slice();
      seen.set(value, twin);
      return twin;
    }
    if (Array.isArray(value)) {
      const twin: unknown[] = [];
      seen.set(value, twin);
      for (const item of value) twin.push(copy(item));
      return twin;
    }
    if (value instanceof Map) {
      const twin = new Map();
      seen.set(value, twin);
      for (const [k, v] of value) twin.set(copy(k), copy(v));
      return twin;
    }
    if (value instanceof Set) {
      const twin = new Set();
      seen.set(value, twin);
      for (const v of value) twin.add(copy(v));
      return twin;
    }
    const twin = Object.create(Object.getPrototypeOf(value));
    seen.set(value, twin);
    for (const key of Object.keys(value)) twin[key] = key === "shape" ? (value as never)[key] : copy((value as never)[key]);
    return twin;
  };
  return copy(root) as T;
}

const nodes = (p: Physics) => [...p.bodies.values()].map((b) => b.position.slice());
const same = (a: Float32Array[], b: Float32Array[]) =>
  a.length === b.length && a.every((p, i) => p.length === b[i].length && p.every((x, k) => Object.is(x, b[i][k])));
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const time = (work: () => void) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};

await takeTurn();
const rows: Record<string, Record<string, unknown>> = {};
for (const { name, setUp, act, frames } of SCENARIOS) {
  const live = createPhysics();
  setUp(live);
  const half = frames >> 1;
  for (let f = 0; f < half; f++) act?.(live, f), live.step(FRAME);

  const saving: number[] = [];
  let saved = live;
  for (let i = 0; i < 25; i++) saving.push(time(() => (saved = checkpoint(live))));

  const steps: number[] = [];
  const future: Float32Array[][] = [];
  for (let f = half; f < frames; f++) steps.push(time(() => live.step(FRAME))), future.push(nodes(live));

  // Replay from the checkpoint must give the same bits, or a rollback would show a jump.
  let exact = true;
  for (let f = half; f < frames; f++) saved.step(FRAME), (exact &&= same(nodes(saved), future[f - half]));

  // What the page does per frame when the future is ready: copy the nodes. Repeated, because one copy is below the clock's resolution.
  const shown = future[0].map((p) => new Float32Array(p.length));
  const show = time(() => {
    for (let n = 0; n < 20000; n++) future[n % future.length].forEach((p, i) => shown[i].set(p));
  }) / 20000;
  rows[name] = {
    "step ms": +median(steps).toFixed(3), "copy ms": +show.toFixed(5), "main thread": `${Math.round(median(steps) / show)}x`,
    "checkpoint ms": +median(saving).toFixed(3), "replay exact": exact,
  };
}
console.table(rows);
