// What a player does to jelly, as fixed scripts. None of them is a held-out scene.
import type { BodyShape, BodyState, CutPlane, Material, MouldId, Physics, Vec3 } from "../../../src/core/types.ts";
import { cutBody } from "../../../src/geometry/index.ts";

export const FRAME = 1 / 60;

/** A solver with the shapes that it wants, for instance on wider cells. */
export interface Engine {
  readonly physics: Physics;
  shape(id: MouldId): BodyShape;
}

/** One run of a script. It may keep things of its own between frames. */
export interface Play {
  act?(frame: number): void;
}

export interface Scene {
  readonly name: string;
  readonly action: string;
  readonly frames: number;
  readonly material?: Partial<Material>;
  /** Frame of the last input. The jelly is left alone from then on. */
  readonly free: number;
  /** The way in which it is pushed or pulled, seen from above. */
  readonly way?: readonly [x: number, z: number];
  /** Where a hand takes hold, from and until which frame, and how far it goes. */
  readonly hand?: { readonly point: Vec3; readonly from: number; readonly until: number; readonly travel: number };
  start(engine: Engine): Play;
}

export const only = (physics: Physics): BodyState => physics.bodies.values().next().value!;

export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Kick = readonly [frame: number, x: number, y: number, z: number];

function hit(name: string, mould: MouldId, kicks: readonly Kick[], more: { height?: number; frames?: number; material?: Partial<Material>; action?: string } = {}): Scene {
  const last = kicks.at(-1);
  const free = last?.[0] ?? 0;
  return {
    name, action: more.action ?? "hit", frames: more.frames ?? free + 150, material: more.material, free, way: last && [last[1], last[3]],
    start({ physics, shape }) {
      physics.addBody(shape(mould), [0, more.height ?? 0.02, 0]);
      return {
        act(frame) {
          for (const [at, ...velocity] of kicks) if (at === frame) physics.impulse([0, 1.2, 0], 1.5, velocity);
        },
      };
    },
  };
}

/** A hand takes the jelly at a point, moves by `path(0..1)` in `seconds`, waits and lets go. */
function pull(name: string, mould: MouldId, point: Vec3, travel: Vec3, moves: number, waits: number): Scene {
  const from = 30, until = from + moves + waits;
  return {
    name, action: "grab and stretch", frames: until + 120, free: until, way: [travel[0], travel[2]],
    hand: { point, from, until, travel: Math.hypot(...travel) },
    start({ physics, shape }) {
      const body = physics.addBody(shape(mould), [0, 0.02, 0]);
      let id = 0;
      return {
        act(frame) {
          if (frame === from) id = physics.grab(body.id, point, 0.42);
          const t = Math.min(1, Math.max(0, (frame - from) / moves));
          const share = t * t * (3 - 2 * t);
          if (frame >= from && frame < until) physics.moveGrab(id, [point[0] + share * travel[0], point[1] + share * travel[1], point[2] + share * travel[2]]);
          if (frame === until) physics.releaseGrab(id);
        },
      };
    },
  };
}

/** The finger of the app: a small ball that is pushed in, held and taken away. */
function poke(name: string, mould: MouldId, from: Vec3, inward: Vec3): Scene {
  return {
    name, action: "poke", frames: 220, free: 90, way: [inward[0], inward[2]],
    start({ physics, shape }) {
      physics.addBody(shape(mould), [0, 0.02, 0]);
      let before = 0;
      return {
        act(frame) {
          const t = (frame - 30) / 60;
          const depth = t < 0 ? 0 : t < 0.7 ? 0.7 * (1 - Math.exp(-9 * t)) : 0.7 * Math.max(0, 1 - 8 * (t - 0.7));
          const speed = (depth - before) / FRAME;
          before = depth;
          const move = (k: number) => inward[k] * speed;
          physics.tools = frame < 30 || frame >= 90 ? [] : [{
            type: "sphere", radius: 0.15, velocity: [move(0), move(1), move(2)],
            center: [from[0] + inward[0] * depth, from[1] + inward[1] * depth, from[2] + inward[2] * depth],
          }];
        },
      };
    },
  };
}

/** Lone, whole jellies. The reference converges back to itself here, so runs are compared one to one. */
export const LONE: readonly Scene[] = [
  hit("drop", "pudding", [], { height: 0.55, frames: 180, action: "drop" }),
  hit("drop from high", "heart", [], { height: 1.6, frames: 180, action: "drop" }),
  hit("wobble", "pudding", [[40, 8, 0, 3]]),
  hit("hard hit", "pudding", [[40, 16, 2, -5]]),
  hit("hit down", "pudding", [[40, 1, -9, 0]]),
  hit("cube", "cube", [[40, 7, 0, 4]]),
  hit("ring", "ring", [[40, -6, 1, 6]]),
  hit("heart", "heart", [[40, 5, 2, 5]]),
  hit("star", "star", [[40, 7, 0, -5]]),
  hit("dome", "dome", [[40, 8, 0, 2]]),
  hit("bear", "bear", [[40, 2, 0, 4]]),
  pull("slow stretch", "cube", [0, 1.15, 0], [0.7, 0.45, 0], 50, 20),
  pull("quick tug", "pudding", [0.3, 1.0, 0.2], [0.5, 0.25, 0.4], 12, 6),
  pull("push down", "dome", [0, 0.9, 0], [0.1, -0.3, 0], 25, 20),
  poke("poke from the side", "pudding", [1.35, 0.7, 0.2], [-1, 0, 0]),
  poke("poke from above", "dome", [0.15, 1.75, 0.1], [0, -1, 0]),
];

/** The range of the sliders, hit in the same way. */
export const MATERIALS: readonly Scene[] = [0.1, 0.4, 0.7, 1].flatMap((firmness) => [0, 0.25, 0.7].map((damping) =>
  hit(`firm ${firmness} damp ${damping}`, "pudding", [[40, 8, 0, 3]], { material: { firmness, damping }, action: "material" })));

function cutAll({ physics }: Engine, plane: CutPlane, welded = false): BodyState[] {
  return [...physics.bodies.values()].flatMap((body) => cutOne(physics, body, plane, welded));
}

function cutOne(physics: Physics, body: BodyState, plane: CutPlane, welded = false): BodyState[] {
  // A solver that changes its cells wants to know before it is cut.
  const result = cutBody((physics as { focus?: (id: number) => BodyState | undefined }).focus?.(body.id) ?? body, plane);
  return result ? physics.splitBody(body.id, result, welded) : [];
}

function push(body: BodyState, velocity: Vec3): void {
  for (let i = 0; i < body.velocity.length; i++) body.velocity[i] += velocity[i % 3];
}

export function centre(p: ArrayLike<number>): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < p.length; i++) sum[i % 3] += (3 * p[i]) / p.length;
  return sum;
}

const upright = (x: number, z: number, angle: number): CutPlane => ({
  origin: [x, 0.5, z], normal: [Math.cos(angle), 0, Math.sin(angle)], roughness: 0, seed: 1,
});

/** Several jellies or pieces. The smallest nudge changes how these end, so only their statistics are compared. */
export const CROWDS: readonly Scene[] = [
  {
    name: "pile", action: "drop on each other", frames: 240, free: 0,
    start({ physics, shape }) {
      physics.addBody(shape("pudding"), [0, 0.02, 0]);
      physics.addBody(shape("cube"), [0.15, 2.3, 0.1]);
      physics.addBody(shape("heart"), [-0.1, 4.4, -0.05]);
      return {};
    },
  },
  {
    // Like the knife of the app: joined below the edge while the blade comes down, then pushed apart a little.
    name: "slice", action: "slice", frames: 200, free: 82,
    start(engine) {
      const { physics } = engine;
      physics.addBody(engine.shape("pudding"), [0, 0.02, 0]);
      const cuts = [upright(0.1, 0, 0.1), upright(-0.35, 0, -0.1), upright(0, 0.1, 1.5)];
      return {
        act(frame) {
          const n = Math.floor((frame - 30) / 18), step = (frame - 30) % 18;
          if (n < 0 || n >= cuts.length) return;
          if (step === 0) cutAll(engine, cuts[n], true);
          if (step <= 10) physics.releaseWelds((_, y) => y > 1.2 - 0.12 * step);
          if (step !== 11) return;
          physics.releaseWelds(() => true);
          const { origin, normal } = cuts[n];
          for (const body of physics.bodies.values()) {
            const [x, , z] = centre(body.position);
            const side = Math.sign((x - origin[0]) * normal[0] + (z - origin[2]) * normal[2]);
            push(body, [0.8 * side * normal[0], 0, 0.8 * side * normal[2]]);
          }
        },
      };
    },
  },
  {
    // Like the hand and the tear front of the app.
    name: "tear", action: "tear", frames: 200, free: 110,
    start({ physics, shape }) {
      const body = physics.addBody(shape("pudding"), [0, 0.02, 0]);
      const fronts: { point: Vec3; radius: number }[] = [];
      let id = 0, seed = 1;
      return {
        act(frame) {
          if (frame === 30) id = physics.grab(body.id, [0.2, 1.05, 0.2], 0.42);
          if (frame >= 30 && frame < 110) physics.moveGrab(id, [0.2 + 0.03 * Math.min(45, frame - 30), 1.05 + 0.045 * Math.min(45, frame - 30), 0.2]);
          if (frame === 110) physics.releaseGrab(id);
          for (const { bodyId, point, direction } of physics.drainTears()) {
            const torn = physics.bodies.get(bodyId);
            if (torn && cutOne(physics, torn, { origin: point, normal: direction, roughness: 0.07, seed: seed++ }, true).length) fronts.push({ point, radius: 0.1 });
          }
          for (const front of fronts) {
            front.radius += 9 * FRAME;
            const [a, b, c] = front.point;
            physics.releaseWelds((x, y, z) => (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2 < front.radius ** 2);
          }
        },
      };
    },
  },
  {
    // Like the mallet of the app: a blow, four rounds of halving, and a burst.
    name: "smash", action: "smash", frames: 220, free: 34,
    start(engine) {
      const { physics } = engine;
      physics.addBody(engine.shape("pudding"), [0, 0.02, 0]);
      const next = random(5);
      return {
        act(frame) {
          if (frame === 30) physics.impulse([0.1, 1.1, 0.1], 1.3, [0, -9, 0]);
          if (frame >= 30 && frame < 34) {
            for (const body of [...physics.bodies.values()]) {
              const angle = 2 * Math.PI * next(), tilt = 1.3 * (next() - 0.5), length = Math.hypot(1, tilt);
              const [x, y, z] = centre(body.position);
              cutOne(physics, body, {
                origin: [x + 0.2 * (next() - 0.5), y + 0.2 * (next() - 0.5), z + 0.2 * (next() - 0.5)],
                normal: [Math.cos(angle) / length, tilt / length, Math.sin(angle) / length], roughness: 0.09, seed: Math.floor(1e6 * next()),
              });
            }
          }
          if (frame !== 34) return;
          for (const body of physics.bodies.values()) {
            const [x, , z] = centre(body.position);
            const out = (4 * (0.6 + 0.8 * next())) / Math.max(0.1, Math.hypot(x, z));
            push(body, [out * x, 2 + 5 * next(), out * z]);
          }
          physics.blast([0, 0.2, 0], 1.6, 3);
        },
      };
    },
  },
  {
    // Cubes of about a third of a unit, two cells of the reference wide.
    name: "small pieces", action: "small pieces", frames: 200, free: 50,
    start(engine) {
      const { physics } = engine;
      physics.addBody(engine.shape("cube"), [0, 0.02, 0]);
      return {
        act(frame) {
          if (frame === 30) for (const x of [-0.37, 0, 0.37]) cutAll(engine, upright(x, 0, 0));
          if (frame === 34) for (const z of [-0.37, 0, 0.37]) cutAll(engine, upright(0, z, Math.PI / 2));
          if (frame === 38) cutAll(engine, { origin: [0, 0.6, 0], normal: [0, 1, 0], roughness: 0, seed: 1 });
          if (frame === 50) physics.blast([0, 0.1, 0], 2, 7);
        },
      };
    },
  },
];
