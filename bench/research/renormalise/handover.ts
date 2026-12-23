// Usage: node bench/research/renormalise/handover.ts
// Exchanges the lattice of a jelly in the middle of a motion. Shows how far the skin jumps in that moment, and how the
// jelly goes on, beside one that keeps its cells.
import type { BodyState, Vec3 } from "../../../src/core/types.ts";
import { createMould, deformSurface } from "../../../src/geometry/index.ts";
import { FRAME } from "./scenes.ts";
import { coarsen } from "./solver/coarsen.ts";
import { REFERENCE_CELL, renormalised } from "./solver/couplings.ts";
import { createPhysics } from "./solver/index.ts";
import { PIXELS } from "./standard.ts";

const skin = (body: BodyState) => {
  const length = body.shape.surface.rest.length, surface = { position: new Float32Array(length), normal: new Float32Array(length) };
  deformSurface(body.shape, body.position, surface);
  return surface.position;
};
const apart = (a: Float32Array, b: Float32Array): [rms: number, most: number] => {
  let sum = 0, most = 0;
  for (let i = 0; i < a.length; i += 3) {
    const d = Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]) * PIXELS;
    sum += d * d;
    most = Math.max(most, d);
  }
  return [Math.sqrt((3 * sum) / a.length), most];
};
/** Momentum, spin around the vertical axis and energy of motion. */
const motion = ({ position: x, velocity: v }: BodyState, mass: Float64Array) => {
  const out = [0, 0, 0, 0, 0];
  mass.forEach((m, i) => {
    for (let k = 0; k < 3; k++) (out[k] += m * v[3 * i + k]), (out[4] += (m * v[3 * i + k] ** 2) / 2);
    out[3] += m * (x[3 * i + 2] * v[3 * i] - x[3 * i] * v[3 * i + 2]);
  });
  return out;
};
const massOf = (body: BodyState) => (body as unknown as { nodeMass: Float64Array }).nodeMass;

const START: Record<string, { velocity: Vec3; height: number; at: number }> = {
  "landing": { velocity: [0, 0, 0], height: 0.5, at: 8 },
  "wobbling": { velocity: [2.5, 0, 0], height: 0.02, at: 12 },
  "hard hit": { velocity: [5, -4, 0], height: 0.02, at: 6 },
  "at rest": { velocity: [0, 0, 0], height: 0.02, at: 150 },
};
const rows: object[] = [];
for (const id of ["pudding", "ring", "bear"] as const) for (const [name, { velocity, height, at }] of Object.entries(START)) for (const way of ["wide to fine", "fine to wide"]) {
  const fine = coarsen(createMould(id, REFERENCE_CELL), 1), wide = coarsen(createMould(id, REFERENCE_CELL), 2);
  const [before, after] = way === "wide to fine" ? [wide, fine] : [fine, wide];
  const worlds = [0, 1].map(() => createPhysics(480, renormalised));
  const bodies = worlds.map((world) => {
    const body = world.addBody(before, [0, height, 0]);
    for (let i = 0; i < body.velocity.length; i++) body.velocity[i] = velocity[i % 3] * (i % 3 === 1 ? 1 : body.position[i - (i % 3) + 1]);
    return body;
  });
  for (let f = 0; f < at; f++) for (const world of worlds) world.step(FRAME);
  const old = skin(bodies[0]), moved = motion(bodies[0], massOf(bodies[0]));
  bodies[0] = worlds[0].exchange(bodies[0].id, after)!;
  const [jump, most] = apart(old, skin(bodies[0])), now = motion(bodies[0], massOf(bodies[0]));
  // The speed of the skin in the frame after, against the body that was left alone.
  for (const world of worlds) world.step(FRAME);
  const [next] = apart(skin(bodies[0]), skin(bodies[1]));
  let later = 0;
  for (let f = 0; f < 60; f++) {
    for (const world of worlds) world.step(FRAME);
    later = Math.max(later, apart(skin(bodies[0]), skin(bodies[1]))[0]);
  }
  rows.push({ jelly: id, name, way, "jump, px": +jump.toFixed(2), "most, px": +most.toFixed(2), "a frame later": +next.toFixed(2), "worst in 1 s": +later.toFixed(1),
    "momentum lost": Math.hypot(...[0, 1, 2].map((k) => now[k] - moved[k])).toFixed(4), "energy kept": (now[4] / moved[4]).toFixed(3) });
}
console.table(rows);
