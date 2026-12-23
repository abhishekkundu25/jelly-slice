import type { BodyShape, BodyState, CutPlane, MouldId, Vec3 } from "../../src/core/types";
import { GRINDER } from "../../src/core/grinder";
import { createMould, cutBody } from "../../src/geometry";
import { createPhysics } from "../reference/physics";

/** One body and the positions of its nodes in every frame of the tape. */
export interface Actor {
  readonly shape: BodyShape;
  readonly flavour: number;
  readonly nodes: readonly Float32Array[];
}

export interface Scene {
  readonly actors: readonly Actor[];
  readonly camera: { yaw: number; pitch: number; distance: number; target: Vec3 };
  readonly hole?: { center: Vec3; radius: number; feeding: number };
  readonly grinder?: { load: number; turnPerFrame: number };
  readonly spatula?: { position: Vec3 };
  /** From this frame on the jelly rests, and nobody says otherwise. */
  readonly restsAfter?: number;
  /** How far the camera turns around the table in a frame. */
  readonly turnPerFrame?: number;
  /** How far the camera moves in a frame, together with what it looks at. */
  readonly slidePerFrame?: Vec3;
  /** Crumbs thrown before the first frame. */
  readonly splash?: number;
}

type World = ReturnType<typeof createPhysics>;
const FRAME = 1 / 60;
/** Frames on a tape. It is played forwards and backwards, so that the jelly never jumps. */
const LENGTH = 40;
const NEAR = { yaw: 0, pitch: 0.326, distance: 6.87, target: [0, 0.55, 0] as Vec3 };

function run(world: World, frames: number): void {
  for (let i = 0; i < frames; i++) world.step(FRAME);
}

/** Plays the frozen solver, so that a scene never changes when the solver in src does. */
function record(world: World, length: number, flavourOf: (index: number) => number, camera = NEAR, each?: () => void): Scene {
  const bodies: BodyState[] = [...world.bodies.values()];
  const nodes = bodies.map((): Float32Array[] => []);
  for (let f = 0; f < length; f++) {
    each?.();
    world.step(FRAME);
    bodies.forEach((body, i) => nodes[i]!.push(body.position.slice()));
  }
  return { actors: bodies.map((body, i) => ({ shape: body.shape, flavour: flavourOf(i), nodes: nodes[i]! })), camera };
}

function put(world: World, mould: MouldId, at: Vec3): void {
  world.addBody(createMould(mould), at);
}

function cutAll(world: World, plane: CutPlane): void {
  for (const body of [...world.bodies.values()]) {
    const result = cutBody(body, plane);
    if (result) world.splitBody(body.id, result, false);
  }
}

const upright = (x: number, z: number, angle: number): CutPlane => ({
  origin: [x, 0.5, z], normal: [Math.cos(angle), 0, Math.sin(angle)], roughness: 0, seed: 1,
});

function wobbling(length = LENGTH, camera = NEAR): Scene {
  const world = createPhysics();
  put(world, "pudding", [0, 0.02, 0]);
  run(world, 20);
  world.impulse([0, 1.4, 0], 1.6, [9, 0, 3]);
  run(world, 5);
  return record(world, length, () => 0, camera);
}

function resting(): Scene {
  const world = createPhysics();
  put(world, "pudding", [0, 0.02, 0]);
  run(world, 240);
  return record(world, 1, () => 0);
}

export const SCENES: Record<string, () => Scene> = {
  /** One pudding that hardly moves any more: every frame looks alike, but is drawn anew. */
  pudding: resting,
  /** The same pudding asleep. */
  still: () => ({ ...resting(), restsAfter: 0 }),
  orbit: () => ({ ...resting(), restsAfter: 0, turnPerFrame: 0.01 }),
  wobble: () => wobbling(),
  /** Leaves the picture over its upper right corner, and is cut in half there at the last of 62 frames. */
  edge: () => ({ ...wobbling(), slidePerFrame: [-0.045, -0.03, 0] }),
  /** Stops in the middle of a wobble. The picture is taken a while later. */
  halt: () => ({ ...wobbling(), restsAfter: 8 }),
  pieces() {
    const world = createPhysics();
    put(world, "pudding", [0, 0.02, 0]);
    run(world, 20);
    for (const x of [-0.42, 0, 0.42]) cutAll(world, upright(x, 0, 0.1));
    for (const z of [-0.45, 0, 0.45]) cutAll(world, upright(0, z, Math.PI / 2));
    cutAll(world, { origin: [0, 0.62, 0], normal: [0, 1, 0], roughness: 0, seed: 1 });
    // The smallest go, so that 30 are left.
    const small = [...world.bodies.values()].sort((a, b) => a.shape.volume - b.shape.volume);
    for (const { id } of small.slice(0, Math.max(0, small.length - 30))) world.removeBody(id);
    world.blast([0, 0.2, 0], 2.4, 5);
    run(world, 26);
    return { ...record(world, LENGTH, () => 0), splash: 1 };
  },
  hole() {
    const camera = { ...NEAR, distance: 8.8 };
    const world = createPhysics();
    put(world, "pudding", [0, 0.02, 0]);
    run(world, 20);
    world.impulse([0.6, 1.2, 0], 1.4, [5, 3, 0]);
    const grab = world.grab([...world.bodies.keys()][0]!, [0.55, 1.2, 0], 0.4);
    let reach = 0;
    const pull = () => world.moveGrab(grab, [0.55 + 0.7 * (reach = Math.min(1, reach + 0.05)), 1.2 + 0.35 * reach, 0]);
    for (let i = 0; i < 16; i++) (pull(), world.step(FRAME));
    return { ...record(world, LENGTH, () => 0, camera, pull), hole: { center: [1.6, 1.75, 0], radius: 0.3, feeding: 0.3 } };
  },
  grinder() {
    const camera = { ...NEAR, distance: 10.5, target: [0.6 * GRINDER.place[0], 1.15, 0.6 * GRINDER.place[2]] as Vec3 };
    const scene = wobbling(LENGTH, camera);
    return { ...scene, grinder: { load: 0.5, turnPerFrame: 0.12 } };
  },
  /** The milky, the darkest and a pale jelly, from close by and above. */
  flavours() {
    const world = createPhysics();
    put(world, "heart", [0, 0.02, 0.3]);
    put(world, "star", [1.5, 0.02, -0.9]);
    put(world, "cube", [-1.4, 0.02, -0.9]);
    run(world, 30);
    world.impulse([0, 1, 0], 2.5, [4, 0, 2]);
    run(world, 5);
    return record(world, LENGTH, (i) => [4, 5, 2][i]!, { yaw: 0.6, pitch: 0.7, distance: 5, target: [0, 0.4, 0] });
  },
  /** A spatula in front of a half cut jelly, whose halves are still joined further down, and two more. */
  spatula() {
    const world = createPhysics();
    put(world, "pudding", [0, 0.02, 0]);
    put(world, "ring", [1.7, 0.02, -1.7]);
    put(world, "bear", [-1.8, 0.02, -1.2]);
    run(world, 30);
    const first = [...world.bodies.values()][0]!;
    const cut = cutBody(first, upright(0.1, 0, 0.3))!;
    world.splitBody(first.id, cut, true);
    world.releaseWelds((_, y) => y > 0.6);
    world.impulse([0, 1.4, 0], 1.2, [3, 0, 1]);
    run(world, 6);
    const count = world.bodies.size;
    return { ...record(world, LENGTH, (i) => (i < count - 2 ? 1 + 2 * i : 0)), spatula: { position: [0.9, 0.3, 0.9] } };
  },
};
