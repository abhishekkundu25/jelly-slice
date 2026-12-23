/** Every number that makes how the picture answers, to be tuned by hand. Seconds are real, lengths are metres of the arena. */

/** Width of the trail at rest and at full speed, and what a long combo adds. */
export const BLADE = { slow: 0.085, fast: 0.150, combo: 0.050, fastest: 45 } as const;
/** On a picture that is held upright a metre is small, and a finger covers more of it. */
export const UPRIGHT = 1.5;
/** How soon the trail gets hot, and cold again. */
export const HEATING = 14, COOLING = 3.5;
/** Jellies in one stroke at which the trail is white hot. */
export const HOTTEST = 5;

/** How far the eye drifts by itself, how far the blade pulls it, and how soon it follows. */
export const DRIFT = 0.16, PULL = 0.016, FOLLOW = 3;
/** The eye comes nearer: at a great cut, when gravity goes, and when it is back. The plane of the blade never gets larger. */
export const PUSH = { great: 1.5, rush: -2.2, bang: 3.2 } as const;
/** How hard the eye is pulled back to its place, and how much that is held back. */
export const SPRING = 70, BRAKE = 11;
/** How far the eye is thrown, and how soon that is over. */
export const SHAKE = { ouch: 0.55, bang: 0.42, miss: 0.14, calms: 5.5 } as const;

/** Until the world is weightless, and until it has its weight back. */
export const RISE = 0.9, FALL = 0.16;
/** How long the blow of gravity shows. */
export const BANG = 0.75;
/** How dark it gets, and how soon it is light again. */
export const GLOOM = { miss: 0.42, ouch: 0.95, clears: 1.9 } as const;

/** How soon the light of a cut is gone. */
export const FLASH = 0.083, BREATH = 0.34;
/** Drops in a cut, by how much is cut. */
export const BEADS = { least: 5, most: 13, fall: 11 } as const;
/** The two lights that run out of a clean cut, and the stars at its ends. */
export const CLEAN = { size: 0.072, fast: 17, life: 0.42, star: 0.8, stays: 0.24 } as const;
/** When the blade comes over a jelly. */
export const TOUCH = { size: 0.34, life: 0.15, lamp: 0.42 } as const;
/** From so far on, the blade and the cut are joined by an arc, for so long. */
export const NICK = { far: 0.14, life: 0.066 } as const;
/** When weight comes back: seconds in which pieces sink into the world, how bright one lights it, and how soon that is gone. */
export const LANDING = { lasts: 1.4, power: 1.05, fades: 3.6, drops: 3, up: 5.5 } as const;
/** Beams of the star come and go with this. */
export const HOLD = 9;
/** The last heart: beats in a second, and how strong. */
export const HEART = { rate: 1.05, power: 0.75 } as const;
/** Seconds for which the rim is gold where the best round has ended. */
export const GOLD = 1.6;
