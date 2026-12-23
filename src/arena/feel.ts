/**
 * Every number that makes the feel of the arena, to be tuned by hand. Lengths are metres of the arena, in which a jelly
 * of size 1 is about 2 wide and the picture about 9 high. Times are seconds of the simulation, unless it says real.
 */

import type { MouldId } from "../core/types";

/** How far away the eye is from the plane in which the blade moves. Everything looks flatter from farther away. */
export const EYE = 18;

// Gravity is `gravityOf` in src/game/tuning.ts, because the waves are written for it.

/** Of jelly in the air: 0 is hardly set and 1 a firm gummy, and how soon a wobble ends, 0 to 1. */
export const FIRMNESS = 0.05, DAMPING = 0.08;
/** The longest step of the jelly. Shorter ones ring longer and cost more. */
export const STEP = 1 / 240;

/** A toss begins stretched along its way: how fast the ends move apart, for each metre between them. */
export const TOSS_STRETCH = 9;
/** How many times firmer a hazard is, which does not wobble. */
export const HARD = 40;
/** How far the axis of a spin leans out of the direction to the eye, in radians. At 0 one only ever sees one side. */
export const SPIN_LEAN = 0.95;
/**
 * The star shows its face all the way, so that one knows it at once: how far it is tipped towards the eye, by how much that
 * differs from one to the next, and how far its axis leans. That makes it tumble a little, and it still never turns away.
 * Seen like that it is larger, so for the blade it is only `size` of that, and as easy to catch as if it turned any way.
 */
export const FACE = { tip: 1.36, vary: 0.3, lean: 0.26, size: 0.93 } as const;
/**
 * Of some others one wants to see a certain side as well: how far they are tipped towards the eye and turned aside, by how
 * much both differ from one to the next, and how far the axis leans. A roll lies across the picture and shows one end.
 */
export const POSES: Partial<Record<MouldId, Pose>> = {
  roll: { tip: 0.3, turn: 0.85, vary: 0.35, lean: 0.4 },
  cat: { tip: 0.2, turn: 1.0, vary: 0.35, lean: 0.35 },
  planet: { tip: 0.42, turn: 0, vary: 0.3, lean: 0.3 },
  medusa: { tip: 0.1, turn: 0, vary: 0.4, lean: 0.3 },
  cake: { tip: 0.45, turn: 0, vary: 0.3, lean: 0.4 },
};
interface Pose {
  readonly tip: number;
  readonly turn: number;
  readonly vary: number;
  readonly lean: number;
}

/** Jellies fly in layers this far apart in depth, so that two that cross do not run into each other. */
export const LAYERS: readonly number[] = [0, 1.7, -1.7, 3.2, -3.2];
/** Hazards have layers of their own in front of everything, even of a giant, so that nothing ever hides one. */
export const HAZARD_LAYERS: readonly number[] = [6.6, 8.2];
/** Real seconds in which a hazard burns out, after it was hit or when gravity goes off. */
export const BURN = 0.4;

/** The blade cuts only above this speed, in metres in a real second. Slower it only touches. */
export const BLADE_SLOWEST = 5;
/** The blade counts as this fast at most for what it does to the jelly. */
export const BLADE_FASTEST = 45;
/** Real seconds over which its speed is taken. */
export const BLADE_MEMORY = 0.05;
/** It counts as sharp for so many real seconds after it was fast enough, also while it rests and a jelly flies over it. */
export const BLADE_SHARP = 0.12;
/** A blade that goes by this near still cuts. */
export const NEAR_MISS = 0.16;
/** A hazard is only this large for the blade. */
export const HAZARD_SIZE = 0.75;
/** A finger that taps may be so far beside a jelly. */
export const FINGER = 0.25;
/** Every cut takes at least this part of the width of a piece, or a cut at the rim would only shave it. */
export const THINNEST = 0.2;
/** The part of its way through a piece that the blade must have made, and that it must make in the next `AHEAD` real seconds as fast as it is. */
export const ENOUGH = 0.12, SOON = 0.5, AHEAD = 0.06;
/** A piece that is smaller than this part of a whole jelly is not cut again but bursts, in `POP` real seconds. */
export const SMALLEST = 0.05, POP = 0.08;
/** So does one up to this size when there is no way to cut it there. */
export const CRUMB = 0.15;
/** When there are more pieces than this, the oldest go: on a phone that is held upright, and in a picture that is `WIDE` times as wide as high, or wider. */
export const MOST_PIECES = [12, 18] as const, UPRIGHT = 0.46, WIDE = 1.6;
/** But none goes in its first `FRESH` seconds. They shrink to nothing in `FADE` real seconds. */
export const FRESH = 0.6, FADE = 0.2;

/** How fast the two sides of a cut part, and how much of the speed of the blade is added to that. */
export const PART = 1.7, PART_BY_SPEED = 0.05;
/** The part of the speed of the blade that it drags the jelly along with. */
export const SWEEP = 0.045;
/** The same once more for the jelly next to the cut, fading over this depth. It makes the soft edges ripple. */
export const RIPPLE = 3, RIPPLE_DEPTH = 0.3;
/** Radians in a second with which halves turn the face of a cut towards the eye, when their colours only show there. */
export const OPEN = 2.1;
/** How much a cut lifts what is cut, so that it stays in the picture a little longer. */
export const LIFT = 0.8;

/** Liquid in the air is only so thick as on the table, or it would stay in the halves and not be drawn out between them. */
export const THIN = 0.35;

/** Without gravity: how soon everything stops and hangs, and how hard the rim of the picture pushes it back. */
export const FLOAT_DRAG = 3.5, FLOAT_RIM = 60;
/** How soon a toss gets to the place where it hangs: the part of the way that is left which it makes in a second. */
export const FLOAT_HOME = 4;
/** Pieces that hang drift back, this far behind the plane of the blade and so soon, so that whole jellies are in front of them. */
export const FLOAT_BACK = -7, FLOAT_AWAY = 4;
/** The part of its size with which a jelly may stand out of the picture then. */
export const FLOAT_OUT = 0.35;
/** When gravity comes back: a blow downwards, and how much heavier everything is for so long. */
export const BANG = 5, BANG_WEIGHT = 1.6, BANG_TIME = 0.5;
