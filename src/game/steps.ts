/**
 * Small feats, from the first line to what only masters do. One is always next, but each counts whenever it is done.
 * They bring nothing: they only tell what one could try. Each shows something that one might not find by oneself.
 */

/** What somebody has done in a round so far. */
export interface Feats {
  /** Most jellies in one stroke, and most of which every one was cut in half. */
  line: number;
  cleanLine: number;
  /** Clean cuts in a row. */
  clean: number;
  /** Cut just before they were gone. */
  late: number;
  /** Whether a giant was cut five times. */
  carved: number;
  /** Waves in a row whose last jelly was cut on its way up. */
  quick: number;
  /** Burrs that broke while they were still asleep, and that burned when the star was cut. */
  asleep: number;
  burned: number;
  /** Times without gravity. */
  rushes: number;
  /** Most that the star caught, and most jellies in the stroke that cut it. */
  caught: number;
  starLine: number;
  /** Most strokes in a row that each opened a whole jelly while nothing fell. */
  row: number;
  /** How often no whole jelly was left when gravity came back. */
  clear: number;
  /** Hearts that came back. */
  hearts: number;
  gold: number;
  /** Most seconds without losing a heart. */
  calm: number;
  /** Whether it was the round of the day, played to its end. */
  day: number;
}

export interface Step {
  /** Kept in the storage, so it must stay as it is. */
  readonly id: string;
  /** Goes on after "Next:". */
  readonly text: string;
  readonly needs: Partial<Readonly<Feats>>;
}

/**
 * In about the order in which players made of code get there: a beginner does the first eleven in ten rounds, an average
 * one has about seven left after twenty, without looking at what is next. The last ones are for masters.
 */
export const STEPS: readonly Step[] = [
  { id: "line2", text: "2 in one stroke", needs: { line: 2 } },
  { id: "star", text: "cut the star", needs: { rushes: 1 } },
  { id: "late", text: "cut one just before it is gone", needs: { late: 1 } },
  { id: "row5", text: "weightless, 5 whole ones in 5 strokes", needs: { row: 5 } },
  { id: "line3", text: "3 in one stroke", needs: { line: 3 } },
  { id: "asleep", text: "break a burr before it lights up", needs: { asleep: 1 } },
  { id: "clear", text: "weightless, leave nothing whole", needs: { clear: 1 } },
  { id: "quick2", text: "cut two waves on their way up", needs: { quick: 2 } },
  { id: "day", text: "play the round of the day", needs: { day: 1 } },
  { id: "heart", text: "win a heart back", needs: { hearts: 1 } },
  { id: "clean6", text: "6 in a row, each in half", needs: { clean: 6 } },
  { id: "gold", text: "catch the golden duck", needs: { gold: 1 } },
  { id: "caught4", text: "cut the star with 4 in the air", needs: { caught: 4 } },
  { id: "line4", text: "4 in one stroke", needs: { line: 4 } },
  { id: "carved", text: "cut one giant 5 times", needs: { carved: 1 } },
  { id: "burned", text: "burn a burr with the star", needs: { burned: 1 } },
  { id: "cleanLine3", text: "3 in one stroke, each in half", needs: { cleanLine: 3 } },
  { id: "starLine3", text: "end a line of 3 with the star", needs: { starLine: 3 } },
  { id: "caught5", text: "cut the star with 5 in the air", needs: { caught: 5 } },
  { id: "calm2", text: "2 minutes without losing a heart", needs: { calm: 120 } },
  { id: "clear5", text: "leave nothing whole 5 times in a round", needs: { clear: 5 } },
  { id: "line5", text: "5 in one stroke", needs: { line: 5 } },
  { id: "row20", text: "weightless, 20 whole ones in 20 strokes", needs: { row: 20 } },
  { id: "line6", text: "6 in one stroke", needs: { line: 6 } },
];

/** How far somebody is. */
export interface Ladder {
  /** The first one that is not done yet, or null when all are. */
  readonly next: Step | null;
  /** Whether each of `STEPS` is done, in their order. */
  readonly done: readonly boolean[];
  /** Those that were done in this round, or in the last one, until the next starts. */
  readonly fresh: readonly Step[];
}

export const noFeats = (): Feats => ({
  line: 0, cleanLine: 0, clean: 0, late: 0, carved: 0, quick: 0, asleep: 0, burned: 0, rushes: 0, caught: 0, starLine: 0, row: 0, clear: 0, hearts: 0, gold: 0, calm: 0, day: 0,
});

/** Those that these feats are enough for. */
export const reached = (feats: Partial<Readonly<Feats>>): readonly Step[] =>
  STEPS.filter(({ needs }) => (Object.keys(needs) as (keyof Feats)[]).every((name) => (feats[name] ?? 0) >= needs[name]!));
