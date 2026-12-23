/**
 * Every number that makes the feel of the arena, to be tuned by hand. Lengths are metres of the arena, in which a jelly
 * of size 1 is about 2 wide and the picture about 9 high. Times are seconds of the simulation, unless it says real.
 */

/** How far away the eye is from the plane in which the blade moves. Everything looks flatter from farther away. */
export const EYE = 18;

/** Downward acceleration. Less makes tosses slower and higher ones possible. */
export const GRAVITY = 15;
/** Near the top of its way a jelly weighs only this part, below this speed, so that it hangs there for a moment. */
export const HANG = 0.5, HANG_BELOW = 4;

/** Of jelly in the air: 0 is hardly set and 1 a firm gummy, and how soon a wobble ends, 0 to 1. */
export const FIRMNESS = 0.2, DAMPING = 0.16;
/** The longest step of the jelly. Shorter ones ring longer and cost more. */
export const STEP = 1 / 240;

/** A toss begins stretched along its way: how fast the ends move apart, for each metre between them. */
export const TOSS_STRETCH = 5;
/** How far the axis of a spin leans out of the direction to the eye, in radians. At 0 one only ever sees one side. */
export const SPIN_LEAN = 0.95;
/** Jellies fly in layers this far apart in depth, so that two that cross do not run into each other. */
export const LAYERS: readonly number[] = [0, 1.7, -1.7, 3.2, -3.2];

/** The blade cuts only above this speed, in metres in a real second. Slower it only touches. */
export const BLADE_SLOWEST = 5;
/** The blade counts as this fast at most for what it does to the jelly. */
export const BLADE_FASTEST = 45;
/** Real seconds over which its speed is taken. */
export const BLADE_MEMORY = 0.05;
/** A blade that goes by this near still cuts. */
export const NEAR_MISS = 0.16;
/** Every cut takes at least this part of the width of a piece, or a cut at the rim would only shave it. */
export const THINNEST = 0.2;
/** The part of its way through a piece that the blade must have made, and that it must make in the next `AHEAD` real seconds as fast as it is. */
export const ENOUGH = 0.12, SOON = 0.5, AHEAD = 0.06;
/** A piece that is smaller than this part of a whole jelly is not cut again. */
export const SMALLEST = 0.03;
/** No more pieces than this. When there are more, only large ones are cut. */
export const MOST_PIECES = 40, LARGE = 0.2;

/** How fast the two sides of a cut part, and how much of the speed of the blade is added to that. */
export const PART = 1.7, PART_BY_SPEED = 0.05;
/** The part of the speed of the blade that it drags the jelly along with. */
export const SWEEP = 0.045;
/** The same once more for the jelly next to the cut, fading over this depth. It makes the soft edges ripple. */
export const RIPPLE = 2.2, RIPPLE_DEPTH = 0.35;
/** How much a cut lifts what is cut, so that it stays in the picture a little longer. */
export const LIFT = 0.8;

/** Without gravity: how soon everything slows down, how soon what falls does, and how the rim of the picture pushes it back. */
export const FLOAT_DRAG = 1.1, FLOAT_RIM = 6;
/** When gravity comes back: a blow downwards, and how much heavier everything is for so long. */
export const BANG = 5, BANG_WEIGHT = 1.6, BANG_TIME = 0.5;
