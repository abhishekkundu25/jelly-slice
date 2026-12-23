import * as THREE from "three";
import { MOULD_FIELDS } from "../geometry/fields";
import { toRest, toWorld, type Pocket, type Pose, type Side } from "./pocket";

/** A piece of jelly that liquid runs along. */
export interface Solid {
  readonly pocket: Pocket;
  /** Where it is now, where it was before the last step, and how long that took. */
  pose: Pose;
  last: Pose;
  took: number;
  /** No part of it is farther from its middle. */
  readonly reach: number;
  /** Whether liquid that comes into its pocket joins the level there, until it is full. If not, it runs along the wall of the pocket. */
  takes: boolean;
}

/** How deep a point at rest is in a piece, negative inside, and the cut that is nearest, if no other wall is nearer. */
export function depthIn({ mould, sides }: Pocket, { x, y, z }: THREE.Vector3): { depth: number; side: Side | null } {
  let depth = MOULD_FIELDS[mould].field(x, y, z), side: Side | null = null;
  for (const one of sides) {
    const { normal: n, reach } = one, d = n.x * x + n.y * y + n.z * z - reach;
    if (d > depth) depth = d, side = one;
  }
  return { depth, side };
}

/** How a place in a piece moves. */
export function speedAt({ x, y, z }: THREE.Vector3, { pose, last, took }: Pick<Solid, "pose" | "last" | "took">): THREE.Vector3 {
  if (pose === last) return new THREE.Vector3();
  const { x: u, y: v, z: w } = toRest(pose, x, y, z);
  return new THREE.Vector3(x, y, z).sub(toWorld(last, u, v, w)).divideScalar(took).clampLength(0, 20);
}
