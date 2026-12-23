// Access to the inside of the frozen reference solver, plus the scenes used by all experiments in this folder.
import type { BodyShape, BodyState, Material, MouldId, Physics, Vec3 } from "../../../src/core/types.ts";
import type { Body } from "../../reference/physics/body.ts";
import { createPhysics } from "../../reference/physics/index.ts";
import type { Stiffness } from "../../reference/physics/material.ts";
import type { Pool } from "../../reference/physics/pool.ts";
import { FRAME, mould, SCENARIOS, type Scenario } from "../../scenarios.ts";

export { FRAME, mould, SCENARIOS, type Scenario };

/** TypeScript hides these fields but JavaScript does not. The reference itself stays untouched. */
export interface Open extends Physics {
  readonly pool: Pool;
  readonly list: Body[];
  readonly stiffness: Stiffness;
  readonly contacts: { tableCount: number; table: Uint32Array };
  layOut(): void;
}

export const reference = (): Open => createPhysics() as unknown as Open;
export const only = (p: Physics): Body => p.bodies.values().next().value as unknown as Body;

/** A body that stood on the table for `seconds`, so that its foot has a film and its creep strain is settled. */
export function settled(id: MouldId, seconds = 2.5, material: Partial<Material> = {}): Open {
  const world = reference();
  Object.assign(world.material, material);
  world.addBody(mould(id), [0, 0.02, 0]);
  for (let f = 0; f < seconds / FRAME; f++) world.step(FRAME);
  return world;
}

/** Everything of a one-body world that the next frame depends on. */
export interface Snapshot {
  readonly x: Float64Array;
  readonly v: Float64Array;
  readonly creep: Float64Array;
  readonly load: Float64Array;
  readonly anchor: Float64Array;
  readonly grip: Float64Array;
}

export const save = ({ pool }: Open): Snapshot => ({
  x: pool.x.slice(), v: pool.v.slice(), creep: pool.creep.slice(),
  load: pool.tableLoad.slice(), anchor: pool.tableAnchor.slice(), grip: pool.tableGrip.slice(),
});

export function load(world: Open, s: Snapshot): void {
  const { pool } = world;
  const body = only(world);
  pool.x.set(s.x);
  pool.v.set(s.v);
  pool.creep.set(s.creep);
  pool.tableLoad.set(s.load);
  pool.tableAnchor.set(s.anchor);
  pool.tableGrip.set(s.grip);
  body.position.set(s.x);
  body.velocity.set(s.v);
  body.wake();
  (world as unknown as { leftover: number }).leftover = 0;
}

export type Kick = { readonly center: Vec3; readonly radius: number; readonly velocity: Vec3 };
export const kick = (world: Physics, k: Kick): void => world.impulse(k.center, k.radius, k.velocity);

/** Largest distance between matching nodes. */
export function gap(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let worst = 0;
  for (let o = 0; o < a.length; o += 3) {
    worst = Math.max(worst, (a[o] - b[o]) ** 2 + (a[o + 1] - b[o + 1]) ** 2 + (a[o + 2] - b[o + 2]) ** 2);
  }
  return Math.sqrt(worst);
}

export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type { Body, BodyShape, BodyState };
