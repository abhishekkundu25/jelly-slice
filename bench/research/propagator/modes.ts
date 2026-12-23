// Usage: node bench/research/propagator/modes.ts
// Kill test 1. How many proper orthogonal modes carry the motion, judged by the largest node error?
import { type Matrix, axpy, dot, principal, row } from "./linalg.ts";
import { FRAME, gap, reference, SCENARIOS } from "./world.ts";

const RANKS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];

function record(name: string): Float64Array[] {
  const scene = SCENARIOS.find((s) => s.name === name)!;
  const world = reference();
  scene.setUp(world);
  const track: Float64Array[] = [];
  for (let f = 0; f < scene.frames; f++) {
    scene.act?.(world, f);
    world.step(FRAME);
    track.push(world.pool.x.slice());
  }
  return track;
}

/** Rotation that best maps the rest shape onto x, by polar iteration, and the centre of x. */
function rigidFrame(x: Float64Array, rest: Float64Array): { r: Float64Array; c: Float64Array; c0: Float64Array } {
  const c = new Float64Array(3), c0 = new Float64Array(3), n = x.length / 3;
  for (let o = 0; o < x.length; o++) {
    c[o % 3] += x[o] / n;
    c0[o % 3] += rest[o] / n;
  }
  let a = new Float64Array(9);
  for (let o = 0; o < x.length; o += 3) {
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[3 * i + j] += (x[o + i] - c[i]) * (rest[o + j] - c0[j]);
  }
  for (let turn = 0; turn < 60; turn++) {
    const [p, q, r, s, t, u, v, w, z] = a;
    const cof = [t * z - u * w, u * v - s * z, s * w - t * v, r * w - q * z, p * z - r * v, q * v - p * w, q * u - r * t, r * s - p * u, p * t - q * s];
    const det = p * cof[0] + q * cof[1] + r * cof[2];
    const g = Math.sqrt(Math.hypot(...cof) / Math.abs(det) / Math.hypot(...a));
    a = a.map((value, i) => 0.5 * (g * value + cof[i] / (det * g)));
  }
  return { r: a, c, c0 };
}

function withoutRigid(track: Float64Array[]): Float64Array[] {
  const rest = track[track.length - 1];
  return track.map((x) => {
    const { r, c, c0 } = rigidFrame(x, rest);
    return x.map((_, o) => {
      const i = o % 3, b = o - i;
      return r[i] * (x[b] - c[0]) + r[3 + i] * (x[b + 1] - c[1]) + r[6 + i] * (x[b + 2] - c[2]) + c0[i];
    });
  });
}

function errors(track: Float64Array[], basis: Matrix, origin: Float64Array): number[] {
  const worst = RANKS.map(() => 0);
  for (const x of track) {
    const left = x.map((value, i) => value - origin[i]);
    const none = new Float64Array(left.length);
    let r = 0;
    RANKS.forEach((rank, i) => {
      for (; r < Math.min(rank, basis.rows); r++) axpy(-dot(left, row(basis, r)), row(basis, r), left);
      worst[i] = Math.max(worst[i], gap(left, none));
    });
  }
  return worst;
}

const table: Record<string, Record<string, string>> = {};
for (const name of ["land", "wobble", "stretch", "poke"]) {
  const world = record(name);
  for (const [label, track] of [["world frame", world], ["rigid part removed", withoutRigid(world)]] as const) {
    const origin = track[track.length - 1];
    const { basis } = principal(track.map((x) => x.map((value, i) => value - origin[i])), 128);
    const worst = errors(track, basis, origin);
    table[`${name}, ${label}`] = Object.fromEntries([
      ...RANKS.map((rank, i) => [rank, worst[i].toFixed(4)]),
      ["needed", String(RANKS[worst.findIndex((w) => w < 0.004)] ?? ">128")],
    ]);
  }
}
console.log("Largest node error after projection on the best modes of the same run, by number of modes");
console.table(table);
