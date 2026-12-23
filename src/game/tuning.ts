/**
 * Every number of the rules, to be tuned by hand. After a change, `node bench/rules.ts` plays some hundred rounds with
 * players made of code and prints what became of the curves in docs/rules.md.
 *
 * Lengths are in "heights": half the height of the picture is 1. Times are seconds of the simulation.
 */
import type { MouldId } from "../core/types.ts";
import type { Spot } from "./contract.ts";

/** How fast things fall, in heights per second squared. Lower: more time for everything, and a sleepier game. */
export const GRAVITY = 2.5;
/** The same in metres of the arena. The arena has to use it, or waves lose their shape. */
export const gravityOf = (half: Spot): number => GRAVITY * half.y;

export const HEARTS = 3;
/** After a heart is lost, nothing else costs one for so long. One mistake is one heart. */
export const MERCY = 1.3;

export const SIZE = {
  /** Radius of an ordinary jelly, in units that are the height of the picture, or less where it is narrow. */
  radius: 0.26,
  /** The picture counts as no wider than this many heights, or the hand would have to travel too far on wide screens. */
  widest: 1.2,
  /** How far across the radius of a mould is in metres of the arena, at size 1. */
  mould: {
    pudding: 1.1, cube: 0.95, ring: 1.15, heart: 1.1, star: 1.15, dome: 1.1, bear: 1, bunny: 1.05, duck: 1.1, octopus: 1.15, wedge: 1.15, wheel: 1.1, burr: 1.08,
    roll: 1.05, cat: 1, planet: 1.08, avocado: 0.95, egg: 0.85, medusa: 0.88, cake: 1,
  } satisfies Record<MouldId, number>,
} as const;

export const POINTS = {
  /** For the first cut through a jelly. */
  whole: 10,
  small: 15,
  gold: 100,
  /** For cuts through its pieces, the second cut first. The last number counts for all that follow. */
  piece: [2, 3, 4, 5, 6],
  /** A jelly pays for no more cuts than this, so that nobody minces one while the others fall. */
  cuts: 7,
  /** The pieces of an octopus and of a giant are worth more. */
  octopus: 2,
  giant: 2,
  /** A giant in this many cuts is "carved". */
  carved: 5,
  carvedBonus: 60,
  /** Two hearts in one stroke, when no heart is missing. */
  sweethearts: 100,
} as const;

/** Several jellies in one stroke. */
export const COMBO = {
  /** For two, three and so on. A single jelly is 10, so that waiting for the fifth is always a thought worth having. */
  pays: [30, 90, 200, 400, 700],
  /** A blade that stays down starts a new combo after so long without a jelly. Scribbling is not a line. */
  gap: 0.3,
  /** After the blade was lifted. A cut can come a little later than the hand, and moves the end of the line by as much. */
  release: 0.06,
} as const;

export const CLEAN = {
  /** The smaller half has to be at least this share of the jelly. */
  share: 0.41,
  /** For a clean cut, times the clean cuts in a row up to `most`. */
  bonus: 3,
  most: 5,
  /** A word for every so many in a row. */
  word: 6,
} as const;

/** Cut on the way down, just before it is gone. */
export const LATE = { below: -0.5, bonus: 25 } as const;

export const METER = {
  /** How full it is when a round starts, and when the very first round does. */
  start: 0.3,
  first: 0.5,
  /** What a filled jelly gives, cut cleanly or not. */
  clean: 0.085,
  rough: 0.06,
  /** Honey is thick and gives more. Only bears and giants carry it. */
  honey: 1.7,
  /** A line fills it too, by so much for each jelly after the first, or it would be best never to wait for one. */
  line: 0.03,
  /** While weightless, liquid already counts for the next time, but less. */
  hanging: 0.2,
} as const;

/** While somebody usually makes fewer points than this, falling costs nothing before so many were cut, and the meter starts higher. */
export const NEW = { score: 1000, cuts: 3, meter: 0.85 } as const;

/**
 * Who usually makes at least `from` points starts as if so many waves had gone by: one for each `points`, up to `most`.
 * It never happens in the round of the day.
 */
export const WARM = { from: 2000, points: 1000, most: 14 } as const;

/** Weightless. */
export const RUSH = {
  seconds: 4.6,
  /** More for every whole jelly that is in the air when the star is cut. They pay like a line of as many, too. */
  caught: 1,
  mostCaught: 5,
  /** The last seconds. They begin with a sky as full as it gets, and then nothing new comes. */
  ending: 1.7,
  /** Whole jellies in it. */
  finale: 6,
  /**
   * Strokes in a row that each open a whole jelly pay more and more: nothing extra for the first, so much for the second,
   * twice that for the third, up to `longest` times. A stroke that hits nothing ends the row, so that aiming pays and
   * swinging does not. Cuts through pieces pay only `piece`, and neither raise the row nor end it.
   */
  opens: 15,
  longest: 6,
  piece: 1,
  /** No whole jelly left at the end, after at least so many cuts: a heart comes back, or points if all are there. */
  clearCuts: 15,
  clearBonus: 150,
  /** Jellies in one picture of the sky before that. */
  count: 4,
  /** The moment of silence at the start: how slow, for how long, and back to normal over how long. */
  hush: { pace: 0.3, over: 0.08, hold: 0.12, back: 0.45 },
  /** Until the next wave is ordered at the earliest, after gravity has come back. */
  after: 0.8,
  /** All of it falls out of the picture first. Then the sky stays empty for so many real seconds, but nobody waits longer than `patience` for the last piece. */
  rest: 0.5,
  patience: 2.4,
  /** Words from so many caught. */
  fullSky: 4,
} as const;

/** The star that starts it. */
export const STAR = {
  /** The top of its way. It comes first and stays longest, and the sky fills up below it. */
  height: 0.55,
  /** Until the first of the others enters, and between them. Who cuts it at once catches one or two. */
  ahead: 0.35,
  beat: 0.36,
  /** Waves until it comes again, when nobody cut it. */
  again: 2,
} as const;

export const HEAT = {
  /** Waves until it is full. */
  waves: 56,
  /** What a wave adds in the round of a day, for everybody alike. */
  daily: 1.35,
  /** What it adds in other rounds: when a heart was lost in it, when not, and when more than half of it was cut in lines. */
  hurt: 0.4,
  fine: 1,
  lines: 1.6,
  /** A wave that was cut in lines adds so much more at the very start, so that the good need not wait for the game to begin. */
  early: 1.8,
  /** Waves come in sets like this: what each adds to the heat, and how many jellies in it are filled. */
  swell: [-0.08, 0, 0.05, -0.04, 0.1, 0.16],
  filled: [1, 1, 1, 0, 2, 1],
  /**
   * How fast the world runs, cold and hot. Beyond full heat it goes on getting faster by as much again in as many
   * waves, up to `fastest`. That ends the round of a master, and only that: the waves stay as they are.
   */
  pace: [0.84, 1.08] as readonly [number, number],
  fastest: 1.45,
} as const;

/**
 * A set of waves has a face: a few looks, and two patterns that come back, so that one knows them by the end of it. Which of
 * the two comes at each beat of the swell. The one in the middle is any other.
 */
export const SETS = { order: [0, 1, 0, -1, 1, 0], least: 5 } as const;

export const WAVES = {
  /** The time that the arena gets to prepare one. */
  lead: 0.3,
  /** From the last toss of a wave to the first of the next, cold and hot. */
  gap: [1.2, 0.36] as readonly [number, number],
  /** More after a set, and after a lost heart. */
  rest: 0.8,
  hurt: 0.8,
  /** Whole jellies that may still fly when the next wave comes, from this heat on. */
  overlap: [0.3, 0.55, 0.8],
  /** After so many waves in a row whose last jelly was cut on its way up, the next one comes while so many more still fly. */
  quick: 2,
  storm: 2,
  /** At once, burrs too. The arena can do no more. */
  mostWhole: 6,
  /** Exactly one surprise in so many waves. */
  surprise: 15,
} as const;

/** What must not be cut. */
export const BURRS = {
  /** Heat from which they come, the chance that a wave has one, cold and hot, and the heat for a second one. */
  from: 0.08,
  chance: [0.45, 0.95] as readonly [number, number],
  second: 0.55,
  /** For so long after it has entered it does no harm: no hand can call off a stroke because of it yet. */
  asleep: 0.6,
  /** Free space around it that every jelly has for some time on its way, and for how long. */
  room: 0.1,
  free: 0.45,
} as const;

/** What a hand can do in real seconds, by which waves are checked before they are tossed. */
export const HAND = {
  /** From when a jelly shows until a blade can be there. */
  see: 0.3,
  /** For one stroke and the way to the next. */
  stroke: 0.34,
} as const;

/** Few, short, and only for moments that one would tell somebody about. */
export const WORDS = {
  lines: ["Threaded", "Skewered", "Kebab", "Whole tray"],
  butter: "Butter",
  late: "Phew",
  carved: "Carved",
  fullSky: "Full sky",
  clearSky: "Clear sky",
  gold: "Quack!",
  sweethearts: "Sweethearts",
  best: "Best yet",
} as const;

/** The end: how slow it gets, how soon. */
export const OVER = { pace: 0.3, over: 0.25 } as const;
