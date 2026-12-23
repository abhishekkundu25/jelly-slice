import * as THREE from "three";
import { vec3 } from "./lab";
import type { Bench, Pointer, Tool } from "./tool";

const PINCH_RADIUS = 0.42;

export function createHand({ lab, view, audio }: Bench): Tool {
  let grab: { id: number; from: THREE.Vector3; to: THREE.Vector3 } | null = null;
  const shown = new THREE.Vector3();
  let speed = 0;
  let learned = false;
  return {
    hint: "Drag the jelly to stretch it. Pull hard and it tears",
    visual: { type: "none" },
    colliders: [],
    slice: 0,
    get learned() {
      return learned;
    },
    get squish() {
      return grab ? Math.min(1, speed / 7) : 0;
    },
    press(at) {
      const hit = lab.hit(view.ray(at.x, at.y));
      if (!hit) return false;
      const from = new THREE.Vector3(...hit.point);
      audio.expect("tear", lab.pieces.get(hit.bodyId)!.size);
      shown.copy(from);
      grab = { id: lab.physics.grab(hit.bodyId, hit.point, PINCH_RADIUS), from, to: from.clone() };
      audio.poke(0.35, view.pan(from));
      return true;
    },
    drag(at: Pointer) {
      if (!grab) return;
      grab.to.copy(view.onFacingPlane(at.x, at.y, grab.from));
      grab.to.y = Math.max(0.05, grab.to.y);
      if (grab.to.distanceTo(grab.from) > 0.6) learned = true;
    },
    lift() {
      if (!grab) return;
      lab.physics.releaseGrab(grab.id);
      const stretch = Math.min(1, grab.to.distanceTo(grab.from) / 1.6);
      if (stretch > 0.08) audio.release(stretch, view.pan(grab.to));
      grab = null;
    },
    update(dt) {
      if (!grab) return;
      const before = shown.clone();
      shown.lerp(grab.to, 1 - Math.exp(-30 * dt));
      speed = before.distanceTo(shown) / Math.max(dt, 1e-3);
      lab.physics.moveGrab(grab.id, vec3(grab.to));
    },
  };
}
