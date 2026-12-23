import * as THREE from "three";
import type { ToolCollider } from "../core/types";
import { vec3 } from "./lab";
import type { Bench, Marks, Tool } from "./tool";

const RADIUS = 0.17;
const DEPTH = 0.75;
/** How quickly the jelly gives way under the pointer, per second. */
const PRESS = 20;
const FOLLOW = 45;
/** Seconds that even the shortest tap presses, so that it always sets the jelly wobbling. */
const TAP = 0.13;
/** The jolt that a poke starts with: how far around the pointer it reaches, and its speed. */
const JOLT_REACH = 0.8, JOLT = 9;

/** Presses a round dent into the jelly under the pointer. Nothing but the jelly shows it. */
export function createPoke({ lab, view, audio }: Bench): Tool {
  const position = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  let press: { readonly anchor: THREE.Vector3; readonly inward: THREE.Vector3; held: number; lifted: boolean } | null = null;
  const marks: Marks = { points: [], cuts: [], pokes: [] };
  let learned = false;
  let colliders: ToolCollider[] = [];

  function letGo(): void {
    if (press) audio.release(0.2 + 0.25 * Math.min(1, press.held), view.pan(position));
    press = null;
    colliders = [];
    velocity.set(0, 0, 0);
  }

  return {
    hint: "Poke the jelly, or press and hold",
    slice: 0,
    visual: { type: "none" },
    cursor: "pointer",
    marks,
    get learned() {
      return learned;
    },
    get colliders() {
      return colliders;
    },
    get squish() {
      return press ? Math.min(1, velocity.length() / 6) : 0;
    },
    press(at) {
      const ray = view.ray(at.x, at.y);
      const hit = lab.hit(ray);
      if (!hit) return false;
      const inward = ray.direction.clone().addScaledVector(new THREE.Vector3(...hit.normal), -1.4).normalize();
      press = { anchor: new THREE.Vector3(...hit.point), inward, held: 0, lifted: false };
      position.copy(press.anchor).addScaledVector(inward, -RADIUS);
      audio.poke(0.7, view.pan(press.anchor));
      lab.physics.impulse(hit.point, JOLT_REACH, vec3(inward.clone().multiplyScalar(JOLT)));
      marks.pokes.splice(0, marks.pokes.length, { ...at, time: performance.now() });
      if (typeof navigator !== "undefined") navigator.vibrate?.(8);
      learned = true;
      return true;
    },
    drag(at) {
      if (press && !press.lifted) press.anchor.copy(view.onFacingPlane(at.x, at.y, press.anchor));
    },
    lift() {
      if (press) press.lifted = true;
    },
    update(dt) {
      if (!press) return;
      if (press.lifted && press.held >= TAP) return letGo();
      press.held += dt;
      const depth = DEPTH * (1 - Math.exp(-PRESS * press.held));
      const goal = press.anchor.clone().addScaledVector(press.inward, depth - RADIUS);
      goal.y = Math.max(RADIUS, goal.y);
      const before = position.clone();
      position.lerp(goal, 1 - Math.exp(-FOLLOW * dt));
      velocity.copy(position).sub(before).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 25);
      colliders = [{ type: "sphere", center: vec3(position), velocity: vec3(velocity), radius: RADIUS }];
    },
  };
}
