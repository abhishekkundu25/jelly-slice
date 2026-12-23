// A test bed without contacts: the lowest layer of nodes is nailed to the table, so that only the elastic part of the
// solver differs between methods. `sweep` is the substep of the reference.
import type { MouldId } from "../../../src/core/types.ts";
import { solveCells } from "../../reference/physics/elasticity.ts";
import type { Stiffness } from "../../reference/physics/material.ts";
import type { Pool } from "../../reference/physics/pool.ts";
import { type Body, type Kick, only, settled } from "./world.ts";

export const TAU = 1 / 720;

export interface Clamped {
  readonly pool: Pool;
  readonly body: Body;
  readonly stiffness: Stiffness;
  readonly size: number;
  /** Settled state. */
  readonly x: Float64Array;
  readonly creep: Float64Array;
}

export function clamped(id: MouldId): Clamped {
  const world = settled(id, 1);
  const body = only(world), { pool } = world;
  const rest = body.shape.lattice.nodeRest;
  for (let i = 0; i < body.nodeCount; i++) {
    if (rest[3 * i + 1] > 1e-6) continue;
    pool.invMass[i] = 0;
    for (let k = 0; k < 3; k++) pool.x[3 * i + k] = rest[3 * i + k];
  }
  pool.v.fill(0);
  const jelly = { pool, body, stiffness: { ...world.stiffness }, size: body.shape.lattice.cellSize };
  for (let s = 0; s < 6000; s++) {
    sweep(jelly, TAU);
    if (s < 3000) for (let o = 0; o < pool.v.length; o++) pool.v[o] *= 0.99;
  }
  pool.v.fill(0);
  return { ...jelly, x: pool.x.slice(), creep: pool.creep.slice() };
}

export function restore({ pool, x, creep }: Clamped, kicks: readonly Kick[]): void {
  pool.x.set(x);
  pool.creep.set(creep);
  pool.v.fill(0);
  for (const { center, radius, velocity } of kicks) {
    for (let o = 0; o < x.length; o += 3) {
      const t = ((x[o] - center[0]) ** 2 + (x[o + 1] - center[1]) ** 2 + (x[o + 2] - center[2]) ** 2) / radius ** 2;
      if (t < 1 && pool.invMass[o / 3] > 0) for (let k = 0; k < 3; k++) pool.v[o + k] += (1 - t) ** 2 * velocity[k];
    }
  }
}

export const GRAVITY = 100;

export function sweep({ pool, body, stiffness, size }: Omit<Clamped, "x" | "creep">, dt: number, sweeps = 1): void {
  const { x, prev, v, invMass } = pool;
  prev.set(x);
  for (let o = 0; o < x.length; o++) if (invMass[(o / 3) | 0] > 0) x[o] += (v[o] - (o % 3 === 1 ? GRAVITY * dt : 0)) * dt;
  for (let s = 0; s < sweeps; s++) solveCells(pool, 0, body.cellCount, size, stiffness, dt);
  for (let o = 0; o < x.length; o++) v[o] = (x[o] - prev[o]) / dt;
}
