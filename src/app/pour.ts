import type { CutPlane, MouldId } from "../core/types";
import { createFilled, cutBody, deformSurface } from "../geometry";
import { Liquids, poseOf, sidesOf } from "../liquid";
import { DEFAULT_GRAVITY, type createPhysics } from "../physics";
import { FLAVOURS, LIQUIDS } from "../render";
import type { Stage } from "./stage";

const FRAME = 1 / 60;
/** Steps with gravity and without, and how many of them are drawn. More only make loading longer. */
const HEAVY = 2, LIGHT = 1, DRAWN = 1;
const PLANE: CutPlane = { origin: [0, 0.6, 0], normal: [1, 0, 0], roughness: 0, seed: 1 };

/**
 * Lets a jelly run out where nobody sees it. The engine compiles code when it first runs, and all code for loose liquid
 * first runs in one frame, which stalled. The liquid is not that of the game, so nothing of this is left, not even in
 * its random numbers. The caller clears the physics.
 */
export function pourOnce(physics: ReturnType<typeof createPhysics>, stage: Stage, mould: MouldId): void {
  const liquids = new Liquids(LIQUIDS.map(({ id }) => id)), [filling] = LIQUIDS, [flavour] = FLAVOURS;
  const whole = physics.addBody(createFilled(mould), [0, 0.02, 0]);
  liquids.fill(whole, mould, filling!.id);
  liquids.step(FRAME, [], DEFAULT_GRAVITY);
  const pose = poseOf(whole), parts = physics.splitBody(whole.id, cutBody(whole, PLANE)!, false), sides = sidesOf(pose, PLANE, parts.map(poseOf));
  liquids.split(whole.id, pose, parts, sides);
  const bodies = parts.map((state, i) => {
    for (let k = 0; k < state.position.length; k += 3) state.position[k]! -= 0.2 * sides[i]!.normal.x;
    const { length } = state.shape.surface.rest, surface = { position: new Float32Array(length), normal: new Float32Array(length) };
    deformSurface(state.shape, state.position, surface);
    stage.addBody(state.id, state.shape, surface, { flavour: flavour!, filling: filling!, mould, clear: true });
    return { state, surface, mould, sides: [sides[i]!] };
  });
  stage.setLiquids(liquids);
  for (let i = 0; i < HEAVY + LIGHT; i++) {
    liquids.step(FRAME, bodies, i < HEAVY ? DEFAULT_GRAVITY : 0);
    if (i < DRAWN) stage.render(0);
  }
  for (const { id } of parts) stage.removeBody(id);
}
