import { seedOfDay } from "../game/records";

/** Every day of the week has a colour, and the jelly of the day wears it. */
export const COLOURS = ["blueberry", "lime", "orange", "kiwi", "lychee", "clementine", "sunset"] as const;

export interface Day {
  readonly seed: number;
  readonly colour: (typeof COLOURS)[number];
  /** What its round brought, or null if nobody played it. */
  readonly score: number | null;
}

const LONG = 7;

/**
 * The days up to this one, today last. It begins with the first one that was played, so that somebody new does not look
 * at a row of days that were missed before there was a game.
 */
export function weekOf(now: Date, scoreOf: (seed: number) => number | null): readonly Day[] {
  const days = Array.from({ length: LONG }, (_, i): Day => {
    // Noon, because there are days that begin at one o'clock.
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (LONG - 1 - i), 12);
    const seed = seedOfDay(day.getFullYear(), day.getMonth() + 1, day.getDate());
    return { seed, colour: COLOURS[day.getDay()]!, score: scoreOf(seed) };
  });
  const first = days.findIndex(({ score }) => score !== null);
  return days.slice(first < 0 ? -1 : first);
}

/** How large the jelly of each day is, 0 for a day that was missed. The best one is 1, and even a poor one can be seen. */
export function sizesOf(days: readonly Day[]): readonly number[] {
  const most = Math.max(1, ...days.map(({ score }) => score ?? 0));
  return days.map(({ score }) => (score === null ? 0 : 0.5 + 0.5 * Math.sqrt(score / most)));
}
