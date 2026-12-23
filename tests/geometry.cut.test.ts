import { describe, expect, test } from "vitest";
import type { BodyShape, BodyState, CutPlane, MouldId, Vec3 } from "../src/core/types.ts";
import * as geometry from "../src/geometry/index.ts";
import * as reference from "./reference/index.ts";

const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus"];

/** A deterministic source of numbers from 0 to 1. */
function randomOf(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** The first place where two values differ, down to the bits of numbers, or null. */
function firstDifference(a: unknown, b: unknown, path = ""): string | null {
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

const stateOf = (shape: BodyShape, position: Float32Array): BodyState => ({ id: 1, shape, position, velocity: position });

function unit(random: () => number): Vec3 {
  const v = [random() - 0.5, random() - 0.5, random() - 0.5];
  return v.map((x) => x / Math.hypot(...v)) as unknown as Vec3;
}

/** Twists, bends and dents the nodes, and tears them out of place now and then. */
function warp(rest: Float32Array, random: () => number): Float32Array {
  const [twist, bend, dent, phase] = [2 * random() - 1, random() - 0.5, 0.2 * random() - 0.1, 6 * random()];
  const mess = random() < 0.1 ? 0.1 : 0;
  return rest.map((_, i) => {
    const at = i - (i % 3);
    const [x, y, z] = [rest[at], rest[at + 1] - 0.5, rest[at + 2]];
    const turned = [
      x * Math.cos(twist * y) - z * Math.sin(twist * y) + bend * y * y,
      0.5 + y + dent * Math.sin(3 * x + phase),
      x * Math.sin(twist * y) + z * Math.cos(twist * y),
    ];
    return turned[i % 3] + mess * (random() - 0.5);
  });
}

function planeThrough(position: Float32Array, random: () => number): CutPlane {
  const node = () => 3 * Math.floor((random() * position.length) / 3);
  const [a, b] = [node(), node()];
  const origin = [0, 1, 2].map((k) => (position[a + k] + position[b + k]) / 2) as unknown as Vec3;
  return { origin, normal: unit(random), roughness: random() < 0.5 ? 0.02 + 0.1 * random() : 0, seed: Math.floor(1e6 * random()) };
}

describe("the compiled cutter", () => {
  test.each(MOULDS)("makes the same pieces of a %s as the reference, bit for bit", (mould) => {
    const random = randomOf(1 + MOULDS.indexOf(mould));
    const shapes = [reference.createMould(mould)];
    let cuts = 0;
    for (let i = 0; i < 40; i++) {
      const at = Math.floor(random() * shapes.length);
      const position = warp(shapes[at].lattice.nodeRest, random);
      const plane = planeThrough(position, random);
      const expected = reference.cutBody(stateOf(shapes[at], position), plane);
      expect(firstDifference(geometry.cutBody(stateOf(shapes[at], position), plane), expected)).toBeNull();
      if (!expected) continue;
      cuts++;
      shapes.splice(at, 1, ...expected.pieces.map((piece) => piece.shape));
    }
    expect(cuts).toBeGreaterThan(8);
  });

  test("cuts nothing where the reference cuts nothing", () => {
    const shape = reference.createMould("cube");
    const { nodeRest } = shape.lattice;
    const broken = nodeRest.map((x, i) => (i === 40 ? NaN : x));
    const plane: CutPlane = { origin: [0, 0.4, 0], normal: [1, 0, 0], roughness: 0, seed: 1 };
    expect(geometry.cutBody(stateOf(shape, broken), plane)).toBeNull();
    expect(geometry.cutBody(stateOf(shape, nodeRest), { ...plane, origin: [9, 0, 0] })).toBeNull();
  });

  test("gives the same pieces whatever was cut before", () => {
    const shape = reference.createMould("star");
    const plane: CutPlane = { origin: [0, 0.4, 0], normal: [1, 0, 0], roughness: 0.08, seed: 5 };
    const cut = () => geometry.cutBody(stateOf(shape, shape.lattice.nodeRest), plane);
    const first = cut();
    geometry.cutBody(stateOf(shape, shape.lattice.nodeRest), { ...plane, normal: [0, 0, 1], seed: 9 });
    expect(firstDifference(cut(), first)).toBeNull();
  });
});
