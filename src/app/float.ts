import type { Gadget } from "./gadget";
import type { Bench } from "./tool";

const HEIGHT = 1;
/** Pull to the drifting height and to the middle of the table. */
const RISE = 3, GATHER = 0.4;
/** Pieces drift freely up to this distance from the middle, and are held back beyond it. */
const ROOM = 1.5;
const WALL = 9;
/** The air stops drifting jelly slowly, but fast jelly soon. */
const DRAG = 0.6, BRAKE = 0.9;
/** Upward pull that frees jelly from the table. It ends when the jelly is this far above it. */
const PEEL = 14;
const CLEAR = 0.08;

/** Switches gravity off. Jelly drifts, wobbles and bumps into itself. */
export function createFloat({ lab, audio }: Bench): Gadget {
  const gravity = lab.physics.gravity;
  let on = false;

  return {
    get on() {
      return on;
    },
    set on(value) {
      if (value === on) return;
      on = value;
      lab.physics.gravity = on ? 0 : gravity;
      audio.gravity(on);
    },
    present: false,
    press: () => false,
    drag() {},
    lift() {},
    colliders: [],
    show() {},
    update(dt) {
      if (!on || dt === 0) return;
      for (const [id, { surface }] of lab.pieces) {
        const centre = lab.centre(id);
        const velocity = lab.velocity(id);
        const push = velocity.clone().multiplyScalar(-Math.min(0.5, (DRAG + BRAKE * velocity.length()) * dt));
        const away = Math.hypot(centre.x, centre.z);
        const inwards = GATHER + WALL * Math.max(0, 1 - ROOM / Math.max(away, 1e-3));
        push.x -= inwards * centre.x * dt;
        push.z -= inwards * centre.z * dt;
        push.y += RISE * (HEIGHT + 0.35 * Math.sin(id * 2.4) - centre.y) * dt;
        if (velocity.y < 2 && lowest(surface.position) < CLEAR) push.y += PEEL * dt;
        // Every piece sways in its own rhythm, so that nothing ever hangs dead still.
        push.x += 0.5 * Math.sin(performance.now() * 0.0007 + id) * dt;
        push.z += 0.5 * Math.cos(performance.now() * 0.0009 + 2 * id) * dt;
        lab.push(id, push);
      }
    },
  };
}

function lowest(position: Float32Array): number {
  let low = Infinity;
  for (let i = 1; i < position.length; i += 3) low = Math.min(low, position[i]!);
  return low;
}
