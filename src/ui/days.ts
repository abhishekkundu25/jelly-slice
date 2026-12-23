import { seedOfDay, type Day as Kept } from "../game/records";

/** Every day of the week has a colour, and the jelly of the day wears it. */
const COLOURS = ["blueberry", "lime", "orange", "kiwi", "lychee", "clementine", "sunset"] as const;

export interface Day extends Kept {
  readonly colour: (typeof COLOURS)[number];
}

export const seedNow = (now = new Date()): number => seedOfDay(now.getFullYear(), now.getMonth() + 1, now.getDate());

export const colourOf = (seed: number): Day["colour"] => COLOURS[new Date(Math.floor(seed / 10000), (Math.floor(seed / 100) % 100) - 1, seed % 100).getDay()]!;

/**
 * The last days as the card shows them. They begin with the first one that was played, so that somebody new does not look
 * at a row of days that were missed before there was a game.
 */
export function weekFrom(days: readonly Kept[]): readonly Day[] {
  const first = days.findIndex(({ score }) => score !== null);
  return days.slice(first < 0 ? -1 : first).map((day) => ({ ...day, colour: colourOf(day.seed) }));
}

/** How large the jelly of each day is, 0 for a day that was missed. The best one is 1, and even a poor one can be seen. */
export function sizesOf(days: readonly Kept[]): readonly number[] {
  const most = Math.max(1, ...days.map(({ score }) => score ?? 0));
  return days.map(({ score }) => (score === null ? 0 : 0.5 + 0.5 * Math.sqrt(score / most)));
}
