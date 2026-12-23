import * as THREE from "three";
import { vec3 } from "./lab";
import type { Bench, Tool } from "./tool";

export interface Stone extends Tool {
  /** Hands the renderer what to draw. */
  show(stage: Bench["stage"]): void;
}

/** Jelly seconds rewound per second: at first, and after holding on for a while. */
const SPEED = 1, TOP_SPEED = 2.8;
const SPEED_UP = 1.6;
/** Pixels of sideways drag that change the speed by one. Dragging right far enough runs time forwards. */
const DRAG = 90;
/** Distance from the jelly to the stone, towards the camera. */
const CLOSER = 1.5;

/** Turns back time while it is held. */
export function createStone({ lab, view, audio }: Bench): Stone {
  const position = new THREE.Vector3(0, 1.2, 2);
  let held: { from: number; x: number; time: number } | null = null;
  let shown = false;
  let learned = false;
  let turn = 0;
  let spin = 0;

  const stone = {
    hint: "Hold to turn back time. Drag sideways to scrub",
    squish: 0,
    slice: 0,
    colliders: [],
    visual: { type: "none" } as const,
    /** 0 to 1, how much of its power shows. */
    power: 0,
    get learned() {
      return learned;
    },
    press({ x }: { x: number }) {
      held = { from: x, x, time: 0 };
      return true;
    },
    drag({ x }: { x: number }) {
      if (held) held.x = x;
    },
    lift() {
      if (!held) return;
      held = null;
      if (!lab.rewinding) return;
      lab.resume();
      audio.resume();
      view.jolt(0.03);
    },
    update(dt: number, at: { x: number; y: number } | null) {
      const wanted = held ? 1 : 0;
      stone.power += (wanted - stone.power) * (1 - Math.exp(-(held ? 7 : 4) * dt));
      let moved = 0;
      if (held && dt > 0) {
        held.time += dt;
        const steady = SPEED + (TOP_SPEED - SPEED) * Math.min(1, held.time / SPEED_UP);
        const speed = THREE.MathUtils.clamp(steady - (held.x - held.from) / DRAG, -TOP_SPEED, 2 * TOP_SPEED);
        moved = lab.rewind(speed * stone.power * dt) / dt;
        if (moved > 0.2 && held.time > 0.6) learned = true;
      }
      const goal = held ? -4 * moved : 0.5;
      spin += (goal - spin) * (1 - Math.exp(-9 * dt));
      turn += spin * dt;
      shown = held !== null || at !== null;
      if (at) {
        const near = lab.middle.setY(0.7).addScaledVector(view.forward(), -CLOSER);
        position.lerp(view.onFacingPlane(at.x, at.y, near), 1 - Math.exp(-20 * dt));
      }
      audio.setRewind(stone.power, moved);
    },
    show(stage: Bench["stage"]) {
      stage.setStone(shown ? { position: vec3(position), turn, power: stone.power } : null);
    },
  };
  return stone;
}
