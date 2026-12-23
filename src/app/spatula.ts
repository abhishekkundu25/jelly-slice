import * as THREE from "three";
import type { ToolVisual } from "../render";
import { vec3 } from "./lab";
import type { Bench, Tool } from "./tool";

const FLOOR = 0.03;
const HANDLE_TURN = 0.7;
const HOLD_RADIUS = 0.95;
/** Distance from the pointer to the plate while the spatula waits in front of a piece. */
const STANDOFF = 0.75;

export function createSpatula({ lab, view, audio }: Bench): Tool {
  const position = new THREE.Vector3(0, FLOOR, 3);
  const goal = position.clone();
  const velocity = new THREE.Vector3();
  /** The pointer's last place in the world, and the grab that keeps the piece on the plate. */
  let held: { at: THREE.Vector3; grab: number } | null = null;
  let learned = false;
  let visual: ToolVisual = { type: "none" };

  return {
    hint: "Press a piece, then drag up to lift or toss it",
    slice: 0,
    get learned() {
      return learned;
    },
    get visual() {
      return visual;
    },
    colliders: [],
    get squish() {
      return held ? Math.min(0.6, velocity.length() / 9) : 0;
    },
    press(at) {
      const hit = lab.hit(view.ray(at.x, at.y));
      const piece = hit && lab.pieces.get(hit.bodyId);
      if (!piece) return false;
      const p = piece.surface.position;
      let x = 0, z = 0, bottom = Infinity;
      for (let i = 0; i < p.length; i += 3) {
        x += p[i]!;
        z += p[i + 2]!;
        bottom = Math.min(bottom, p[i + 1]!);
      }
      goal.set((3 * x) / p.length, Math.max(FLOOR, bottom + 0.01), (3 * z) / p.length);
      const under: [number, number, number] = [goal.x, goal.y + 0.1, goal.z];
      held = { at: view.onFacingPlane(at.x, at.y, goal), grab: lab.physics.grab(piece.state.id, under, HOLD_RADIUS) };
      audio.poke(0.3, view.pan(goal));
      return true;
    },
    drag(at) {
      if (!held) return;
      const now = view.onFacingPlane(at.x, at.y, held.at);
      goal.add(now.clone().sub(held.at));
      held.at.copy(now);
      goal.y = Math.max(FLOOR, goal.y);
      if (goal.y > 0.5) learned = true;
    },
    lift() {
      if (held) lab.physics.releaseGrab(held.grab);
      held = null;
    },
    update(dt, at) {
      if (!held && at) {
        const hit = lab.hit(view.ray(at.x, at.y));
        const level = hit ? new THREE.Vector3(...hit.point) : view.onLevel(at.x, at.y, 0);
        const yaw = view.yaw + HANDLE_TURN;
        if (level) goal.set(level.x + STANDOFF * Math.sin(yaw), 0.12, level.z + STANDOFF * Math.cos(yaw));
      }
      if (!held && !at) {
        visual = { type: "none" };
        return;
      }
      const before = position.clone();
      position.lerp(goal, 1 - Math.exp(-(held ? 16 : 22) * dt));
      velocity.copy(position).sub(before).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 22);
      const yaw = view.yaw + HANDLE_TURN;
      visual = { type: "spatula", position: vec3(position), yaw };
      if (held) lab.physics.moveGrab(held.grab, [position.x, position.y + 0.1, position.z]);
    },
  };
}
