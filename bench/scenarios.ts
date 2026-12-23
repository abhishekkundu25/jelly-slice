import type { BodyState, CutPlane, MouldId, Physics, ToolCollider, Vec3 } from "../src/core/types.ts";
import { createMould, cutBody } from "../src/geometry/index.ts";

export const FRAME = 1 / 60;

/** A fixed script of inputs. The same script drives every solver, so any difference comes from the solver. */
export interface Scenario {
  readonly name: string;
  readonly frames: number;
  setUp(physics: Physics): void;
  /** Runs before every step. */
  act?(physics: Physics, frame: number): void;
}

const shapes = new Map<MouldId, ReturnType<typeof createMould>>();
export function mould(id: MouldId) {
  let shape = shapes.get(id);
  if (!shape) shapes.set(id, (shape = createMould(id)));
  return shape;
}

function first(physics: Physics): BodyState {
  return physics.bodies.values().next().value!;
}

function cutAll(physics: Physics, plane: CutPlane): void {
  for (const body of [...physics.bodies.values()]) {
    const result = cutBody(body, plane);
    if (result) physics.splitBody(body.id, result, false);
  }
}

const upright = (x: number, z: number, angle: number): CutPlane => ({
  origin: [x, 0.5, z], normal: [Math.cos(angle), 0, Math.sin(angle)], roughness: 0, seed: 1,
});

export const SCENARIOS: readonly Scenario[] = [
  {
    name: "land", frames: 180,
    setUp: (p) => void p.addBody(mould("pudding"), [0, 0.55, 0]),
  },
  {
    name: "wobble", frames: 180,
    setUp: (p) => void p.addBody(mould("pudding"), [0, 0.02, 0]),
    act(p, frame) {
      if (frame === 30 || frame === 100) p.impulse([0, 1.4, 0], 1.6, [9, 0, 3]);
    },
  },
  {
    name: "stretch", frames: 180,
    setUp: (p) => void p.addBody(mould("cube"), [0, 0.02, 0]),
    act(p, frame) {
      if (frame === 30) p.grab(first(p).id, [0, 1.3, 0], 0.45);
      if (frame >= 30 && frame < 90) p.moveGrab(1, [0.012 * (frame - 30), 1.3 + 0.012 * (frame - 30), 0]);
      if (frame === 100) p.releaseGrab(1);
    },
  },
  {
    name: "poke", frames: 150,
    setUp: (p) => void p.addBody(mould("dome"), [0, 0.02, 0]),
    act(p, frame) {
      const t = (frame - 20) / 60;
      const down = t > 0 && t < 0.5;
      const y = 2 - 1.6 * Math.min(0.5, Math.max(0, t));
      const tool: ToolCollider = { type: "sphere", center: [0.1, y, 0.1], velocity: [0, down ? -1.6 : 0, 0], radius: 0.28 };
      p.tools = frame > 20 && frame < 90 ? [tool] : [];
    },
  },
  {
    name: "stack", frames: 180,
    setUp(p) {
      p.addBody(mould("pudding"), [0, 0.02, 0]);
      p.addBody(mould("cube"), [0.15, 2.3, 0.1]);
      p.addBody(mould("heart"), [-0.1, 4.4, -0.05]);
    },
  },
  {
    name: "chop", frames: 180,
    setUp: (p) => void p.addBody(mould("pudding"), [0, 0.02, 0]),
    act(p, frame) {
      const cuts: Record<number, CutPlane> = {
        20: upright(0, 0, 0), 30: upright(0, 0, Math.PI / 2), 40: upright(0.35, 0, 0.1), 50: upright(-0.35, 0, -0.1),
        60: { origin: [0, 0.55, 0], normal: [0, 1, 0], roughness: 0, seed: 1 },
      };
      if (cuts[frame]) cutAll(p, cuts[frame]);
      if (frame === 70) p.blast([0, 0, 0] as Vec3, 2, 6);
    },
  },
  {
    name: "rest", frames: 240,
    setUp: (p) => void p.addBody(mould("pudding"), [0, 0.02, 0]),
  },
];
