// Usage: node bench/research/propagator/spectrum.ts
// Kill test 3. Spectrum of the linearised frame map (12 substeps) of a settled jelly with its foot stuck, by the
// Arnoldi method. The map is differentiated by finite differences of the real solver, contacts included.
import { axpy, dot, eigenvalues, type Matrix, zeros } from "./linalg.ts";
import { FRAME, load, only, random, save, settled } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const DEPTH = 400;
const STEP = 1e-6;
/** Brings velocity and creep strain to the scale of a displacement. */
const SPEED = 1 / 25, STRAIN = 0.2;

function spectrum(id: MouldId, twist: number): [number, number][] {
  const world = settled(id);
  for (let f = 0; f < 60; f++) {
    only(world).quietTime = 0;
    world.step(FRAME);
  }
  const start = save(world);
  const nx = start.x.length, size = 2 * nx + start.creep.length;
  const image = (u: Float64Array | null, h: number): Float64Array => {
    const at = u ? {
      ...start,
      x: start.x.map((value, i) => value + h * u[i]),
      v: start.v.map((value, i) => value + (h * u[nx + i]) / SPEED),
      creep: start.creep.map((value, i) => value + h * STRAIN * u[2 * nx + i]),
    } : start;
    load(world, at);
    // `load` publishes single precision velocities, and `step` takes back whatever differs from those.
    world.step(FRAME);
    const { x, v, creep } = world.pool;
    const out = new Float64Array(size);
    out.set(x);
    for (let i = 0; i < nx; i++) out[nx + i] = v[i] * SPEED;
    for (let i = 0; i < creep.length; i++) out[2 * nx + i] = creep[i] / STRAIN;
    return out;
  };
  const next = random(twist);
  const basis: Float64Array[] = [];
  let q = Float64Array.from({ length: size }, (_, i) => (i >= nx && i < 2 * nx ? next() - 0.5 : 0));
  const h: Matrix = zeros(DEPTH, DEPTH);
  let norm = Math.sqrt(dot(q, q));
  for (let k = 0; k < DEPTH; k++) {
    q = q.map((value) => value / norm);
    basis.push(q);
    const plus = image(q, STEP), minus = image(q, -STEP);
    const w = plus.map((value, i) => (value - minus[i]) / (2 * STEP));
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i <= k; i++) {
        const c = dot(w, basis[i]);
        h.data[i * DEPTH + k] += c;
        axpy(-c, basis[i], w);
      }
    }
    norm = Math.sqrt(dot(w, w));
    if (k + 1 < DEPTH) h.data[(k + 1) * DEPTH + k] = norm;
    q = w;
  }
  return eigenvalues(h);
}

for (const id of ["pudding", "cube", "dome"] as MouldId[]) {
  const values = spectrum(id, 1), check = spectrum(id, 2);
  console.log(`\n${id}: multipliers per frame, most persistent first. "check" repeats the count from another random start.`);
  console.table([0.99, 0.95, 0.9, 0.8, 0.7, 0.6, 0.5, 0.3, 0.1, 0.03].map((limit) => ({
    "survives a frame with more than": limit,
    "still there after 0.25 s": (limit ** 15).toExponential(1),
    modes: values.filter((z) => Math.hypot(...z) > limit).length,
    check: check.filter((z) => Math.hypot(...z) > limit).length,
  })));
  console.table(values.filter((z) => z[1] >= 0).slice(0, 24).map((z) => ({
    modulus: Math.hypot(...z).toFixed(4), "frequency Hz": (Math.atan2(z[1], z[0]) / (2 * Math.PI * FRAME)).toFixed(2),
    "amplitude left after one second": (Math.hypot(...z) ** 60).toExponential(1),
  })));
}
