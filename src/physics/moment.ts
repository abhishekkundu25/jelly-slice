import type { ImpactEvent } from "../core/types.ts";
import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";

/** Doubles per contact between bodies. The same number is in pool.ts. */
const JOINT_SIZE = 28;
/** What a step reads of the pool and changes in it. Everything else is worked out again from these, or never changes. */
const DOUBLES = ["x", "v", "creep", "stretch", "nodeStretch", "contactPoint", "contactNormal", "tableLoad", "tableAnchor", "tableGrip", "lastLoad"] as const;
const WORDS = ["lastBody", "lastVertex"] as const;
/** Single numbers and short lists of a body that change with time. `stillPosition` comes after them. */
const NUMBERS = ["topSpeed", "spread", "quietTime", "calmTime", "seal", "slick", "tearCooldown", "sinceImpact"] as const;
const LISTS = ["low", "high", "drift", "sinceTouch"] as const;
const BODY_SIZE = 1 + NUMBERS.length + 3 * LISTS.length;

/**
 * All that the future of a world depends on at the end of a step, if nobody touches it and nothing in it is joined
 * by a half-finished cut. Two worlds with the same bodies in the same order can hand it to each other. It is one block, so
 * that it goes to another thread without a copy.
 */
export interface Moment {
  readonly block: ArrayBuffer;
  readonly joints: number;
  /** The number that the next new body gets. */
  readonly nextId: number;
}

function sizeOf(pool: Pool, bodies: readonly Body[], joints: number): number {
  let bytes = 8 * JOINT_SIZE * joints + 8 * bodies.length ** 2;
  for (const name of DOUBLES) bytes += pool[name].byteLength;
  for (const name of WORDS) bytes += pool[name].byteLength;
  for (const body of bodies) bytes += 8 * BODY_SIZE + body.stillPosition.byteLength;
  return bytes;
}

/** Copies the state of a world out. `used` is a block that nobody needs any more. */
export function saveMoment(pool: Pool, bodies: readonly Body[], travel: Float64Array, nextId: number, used?: ArrayBuffer): Moment {
  const joints = pool.getCount("joints");
  const bytes = sizeOf(pool, bodies, joints);
  const block = used && used.byteLength >= bytes ? used : new ArrayBuffer(bytes);
  let at = 0;
  const put = (list: Float64Array): void => {
    new Float64Array(block, at, list.length).set(list);
    at += list.byteLength;
  };
  for (const name of DOUBLES) put(pool[name]);
  put(pool.joints.subarray(0, JOINT_SIZE * joints));
  put(travel);
  for (const body of bodies) {
    const out = new Float64Array(block, at, BODY_SIZE);
    out[0] = +body.asleep;
    NUMBERS.forEach((name, i) => (out[1 + i] = body[name]));
    LISTS.forEach((name, i) => out.set(body[name], 1 + NUMBERS.length + 3 * i));
    at += 8 * BODY_SIZE;
    put(body.stillPosition);
  }
  for (const name of WORDS) {
    new Uint32Array(block, at, pool[name].length).set(pool[name]);
    at += pool[name].byteLength;
  }
  return { block, joints, nextId };
}

/** Copies a state in that a world with the same bodies has saved. */
export function loadMoment({ block, joints }: Moment, pool: Pool, bodies: readonly Body[], travel: Float64Array): void {
  let at = 0;
  const take = (list: Float64Array): void => {
    list.set(new Float64Array(block, at, list.length));
    at += list.byteLength;
  };
  pool.reserve("joints", JOINT_SIZE * joints);
  pool.setCount("joints", joints);
  for (const name of DOUBLES) take(pool[name]);
  take(pool.joints.subarray(0, JOINT_SIZE * joints));
  take(travel);
  for (const body of bodies) {
    const from = new Float64Array(block, at, BODY_SIZE);
    body.asleep = from[0] === 1;
    NUMBERS.forEach((name, i) => (body[name] = from[1 + i]));
    LISTS.forEach((name, i) => body[name].set(from.subarray(1 + NUMBERS.length + 3 * i, 4 + NUMBERS.length + 3 * i)));
    at += 8 * BODY_SIZE;
    take(body.stillPosition);
  }
  for (const name of WORDS) {
    pool[name].set(new Uint32Array(block, at, pool[name].length));
    at += pool[name].byteLength;
  }
}

/** One step that was worked out before it was needed. */
export interface Foreseen extends Moment {
  readonly impacts: readonly ImpactEvent[];
}
