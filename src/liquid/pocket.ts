import * as THREE from "three";
import type { BodyState, CutPlane, MouldId, Vec3 } from "../core/types";
import { CORES, coreField } from "../geometry/core";
import type { Air } from "./air";

/** Edge of the cubes that a pocket is made of, one point in each, and the volume of one. */
export const GRAIN = 0.08;
export const SPECK = GRAIN ** 3;

/** Where a body is, as one straight map from its rest shape: place + turn * (rest - middle). */
export interface Pose {
  readonly place: THREE.Vector3;
  readonly turn: THREE.Matrix3;
  readonly back: THREE.Matrix3;
  readonly middle: THREE.Vector3;
}

const points = new Map<MouldId, Float32Array>();

/**
 * Points spread evenly over the pocket of a mould, packed xyz. Each has a random place in its cube, or whole layers of
 * them would dip under the surface at once and the level would jump.
 */
export function pointsIn(mould: MouldId): Float32Array {
  const known = points.get(mould);
  if (known) return known;
  const field = coreField(CORES[mould]), found: number[] = [];
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let x = -1.2; x < 1.2; x += GRAIN)
    for (let y = 0; y < 1.6; y += GRAIN)
      for (let z = -1.2; z < 1.2; z += GRAIN) {
        const p = [x + GRAIN * random(), y + GRAIN * random(), z + GRAIN * random()] as const;
        if (field(...p) < 0) found.push(...p);
      }
  const packed = Float32Array.from(found);
  points.set(mould, packed);
  return packed;
}

/** Points on a plane, given at rest, where it goes through the pocket. */
export function pointsOn(mould: MouldId, origin: THREE.Vector3, normal: THREE.Vector3): Float32Array {
  const field = coreField(CORES[mould]), found: number[] = [];
  const across = new THREE.Vector3(...(Math.abs(normal.y) < 0.9 ? [0, 1, 0] : [1, 0, 0])).cross(normal).normalize();
  const along = new THREE.Vector3().crossVectors(normal, across), p = new THREE.Vector3();
  const start = new THREE.Vector3(0, 0.6, 0).addScaledVector(normal, origin.clone().sub(new THREE.Vector3(0, 0.6, 0)).dot(normal));
  for (let i = -18; i <= 18; i++)
    for (let j = -18; j <= 18; j++) {
      p.copy(start).addScaledVector(across, i * GRAIN).addScaledVector(along, j * GRAIN);
      if (field(p.x, p.y, p.z) < 0) found.push(p.x, p.y, p.z);
    }
  return Float32Array.from(found);
}

const restOf = new WeakMap<object, { middle: THREE.Vector3; spread: THREE.Matrix3 }>();

/** The straight map that fits the nodes of a body best. The lattice is never flat, however thin the slice in it. */
export function poseOf({ shape, position }: Pick<BodyState, "shape" | "position">): Pose {
  const rest = shape.lattice.nodeRest;
  let known = restOf.get(shape);
  if (!known) {
    const middle = meanOf(rest);
    known = { middle, spread: products(rest, middle, rest, middle).invert() };
    restOf.set(shape, known);
  }
  const { middle, spread } = known;
  const place = meanOf(position), turn = products(position, place, rest, middle).multiply(spread);
  return { place, turn, back: turn.clone().invert(), middle };
}

function meanOf(packed: Float32Array): THREE.Vector3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < packed.length; i += 3) x += packed[i]!, y += packed[i + 1]!, z += packed[i + 2]!;
  return new THREE.Vector3(x, y, z).multiplyScalar(3 / packed.length);
}

/** The sum of all products of the coordinates in `a` with those in `b`, seen from the middle of each. */
function products(a: Float32Array, from: THREE.Vector3, b: Float32Array, to: THREE.Vector3): THREE.Matrix3 {
  let xu = 0, xv = 0, xw = 0, yu = 0, yv = 0, yw = 0, zu = 0, zv = 0, zw = 0;
  for (let i = 0; i < a.length; i += 3) {
    const x = a[i]! - from.x, y = a[i + 1]! - from.y, z = a[i + 2]! - from.z;
    const u = b[i]! - to.x, v = b[i + 1]! - to.y, w = b[i + 2]! - to.z;
    xu += x * u, xv += x * v, xw += x * w;
    yu += y * u, yv += y * v, yw += y * w;
    zu += z * u, zv += z * v, zw += z * w;
  }
  return new THREE.Matrix3().set(xu, xv, xw, yu, yv, yw, zu, zv, zw);
}

export const toWorld = ({ place, turn, middle }: Pose, x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 =>
  out.set(x, y, z).sub(middle).applyMatrix3(turn).add(place);
export const toRest = ({ place, back, middle }: Pose, x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 =>
  out.set(x, y, z).sub(place).applyMatrix3(back).add(middle);

/** A half space at rest that a piece lies in: dot(normal, p) < reach. The normal has length 1. */
export interface Side {
  readonly normal: THREE.Vector3;
  readonly reach: number;
}

/** What each part of a jelly is behind after a cut, at rest. The first pose is that of the whole, the others are those of the parts. */
export function sidesOf(whole: Pose, { origin, normal: [x, y, z] }: CutPlane, parts: readonly Pose[]): Side[] {
  const normal = new THREE.Vector3(x, y, z).applyMatrix3(whole.turn.clone().transpose()).normalize(), reach = toRest(whole, ...origin).dot(normal);
  return parts.map(({ place }) => {
    const sign = (place.x - origin[0]) * x + (place.y - origin[1]) * y + (place.z - origin[2]) * z > 0 ? -1 : 1;
    return { normal: normal.clone().multiplyScalar(sign), reach: sign * reach };
  });
}

/** Where a cut has opened the pocket of a piece. Both sides of the cut have one with the same key. */
export interface Opening {
  readonly key: number;
  /** Points on it at rest, packed xyz. */
  readonly points: Float32Array;
  readonly middle: Vec3;
  readonly side: Side;
}

export interface Pocket {
  readonly mould: MouldId;
  /** How many times larger the jelly is than its mould. All places, distances and volumes here are those of the mould. */
  readonly size: number;
  readonly liquid: string;
  /** Its points at rest, packed xyz. */
  readonly points: Float32Array;
  readonly openings: readonly Opening[];
  /** Every cut that has made the piece. */
  readonly sides: readonly Side[];
  /** What it holds as one body of liquid. In an open one all of it can be particles, and then this is 0. */
  volume: number;
  readonly air: Air;
}

/** The most liquid that a pocket takes in. */
export const roomIn = ({ points }: Pocket): number => (0.97 * SPECK * points.length) / 3;

/** The cubes of the lattice that a body fills, which tells to which piece a point belongs. */
export function cubesOf({ shape: { lattice } }: Pick<BodyState, "shape">): Set<number> {
  const { cells, nodeRest, cellSize } = lattice, cubes = new Set<number>();
  for (let c = 0; c < cells.length; c += 8) {
    const n = 3 * cells[c]!;
    cubes.add(cubeAt(nodeRest[n]! + cellSize / 2, nodeRest[n + 1]! + cellSize / 2, nodeRest[n + 2]! + cellSize / 2, cellSize));
  }
  return cubes;
}

export const cubeAt = (x: number, y: number, z: number, size: number): number =>
  (Math.floor(x / size) + 64) * 16384 + (Math.floor(y / size) + 64) * 128 + Math.floor(z / size) + 64;
