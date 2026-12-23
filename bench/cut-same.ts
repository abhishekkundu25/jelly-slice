import type { CutResult } from "../src/core/types.ts";
import type { Bench } from "./cut-scenes.ts";

/** The first place where two values differ, down to the bits of numbers, or null. */
export function firstDifference(a: unknown, b: unknown, path = ""): string | null {
  if (Object.is(a, b)) return null;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return `${path}: ${a} and ${b}`;
  if (a.constructor !== b.constructor) return `${path}: ${a.constructor.name} and ${b.constructor.name}`;
  if (ArrayBuffer.isView(a)) {
    const [p, q] = [a, b] as unknown as Float32Array[];
    if (p.length !== q.length) return `${path}: length ${p.length} and ${q.length}`;
    for (let i = 0; i < p.length; i++) if (!Object.is(p[i], q[i])) return `${path}[${i}] of ${p.length}: ${p[i]} and ${q[i]}`;
    return null;
  }
  const keys = Object.keys(a);
  if (keys.join() !== Object.keys(b).join()) return `${path}: keys ${keys.slice(0, 9)} and ${Object.keys(b).slice(0, 9)}`;
  for (const key of keys) {
    const found = firstDifference((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

/** Everything that must agree between two plays of the same scene. */
export function differences(a: Bench, b: Bench): string[] {
  const out: string[] = [];
  if (a.results.length !== b.results.length) return [`${a.results.length} and ${b.results.length} cuts`];
  a.results.forEach((result: CutResult | null, i) => {
    const found = firstDifference(result, b.results[i], `cut ${i}`);
    if (found) out.push(found);
  });
  const nodes = (bench: Bench) => [...bench.physics.bodies.values()].map(({ id, position, velocity }) => ({ id, position, velocity }));
  const found = firstDifference(nodes(a), nodes(b), "bodies at the end");
  if (found) out.push(found);
  const open = firstDifference([...a.gaps], [...b.gaps], "gaps at the end");
  if (open) out.push(open);
  return out;
}
