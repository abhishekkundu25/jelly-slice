/** What stays after a round. The page gives a place to keep it, such as the storage of the browser. */
export interface Keep {
  read(): string | null;
  write(text: string): void;
}

/** What a round was, for its end and for the records. */
export interface Tally {
  score: number;
  seconds: number;
  /** Most jellies in one stroke. */
  line: number;
  /** Most cuts in one time without gravity, and how often there was one. */
  sky: number;
  rushes: number;
  /** Most clean cuts in a row. */
  clean: number;
  cut: number;
  waves: number;
}

export const RECORDS = ["score", "line", "sky", "clean"] as const;
type Best = Record<(typeof RECORDS)[number], number>;
interface Kept {
  rounds: number;
  best: Best;
  /** How long the round with the best score lasted, or 0 if that was not kept yet. */
  bestSeconds: number;
  /** What the first go of each day brought, by the seed of the day. Only the last ones. */
  days: Record<string, number>;
}

const DAYS = 30;
const none = (): Kept => ({ rounds: 0, best: { score: 0, line: 0, sky: 0, clean: 0 }, bestSeconds: 0, days: {} });
const count = (value: unknown) => (typeof value === "number" && value > 0 && Number.isFinite(value) ? value : 0);

/** Nobody can trust what a storage gives back, so anything odd in it counts as nothing. */
function parse(text: string | null): Kept {
  const kept = none();
  try {
    const found = JSON.parse(text ?? "{}") as Partial<Kept>;
    kept.rounds = count(found.rounds);
    for (const name of RECORDS) kept.best[name] = count(found.best?.[name]);
    kept.bestSeconds = count(found.bestSeconds);
    for (const [day, score] of Object.entries(found.days ?? {})) kept.days[day] = count(score);
  } catch {
    return none();
  }
  return kept;
}

export interface Records {
  /** Rounds played to the end. With none, start with the mode "first". */
  readonly rounds: number;
  readonly best: Readonly<Best>;
  /** Seconds, as in `Tally`, after which the round with the best score was over. Null if there was none, or if nobody kept it. */
  readonly bestSeconds: number | null;
  bestOf(mode: string, seed: number): number;
  /** What the round of a day brought, or null if nobody has played it. */
  dayOf(seed: number): number | null;
  /** Returns which records it broke. */
  add(mode: string, seed: number, tally: Tally): readonly (keyof Best)[];
}

export function createRecords(keep?: Keep): Records {
  const kept = parse(keep?.read() ?? null);
  return {
    get rounds() {
      return kept.rounds;
    },
    get best() {
      return kept.best;
    },
    get bestSeconds() {
      return kept.bestSeconds || null;
    },
    bestOf: (mode, seed) => (mode === "daily" ? (kept.days[seed] ?? 0) : kept.best.score),
    dayOf: (seed) => kept.days[seed] ?? null,
    add(mode, seed, tally) {
      const broken = RECORDS.filter((name) => tally[name] > kept.best[name]);
      for (const name of broken) kept.best[name] = tally[name];
      if (broken.includes("score")) kept.bestSeconds = tally.seconds;
      // The first go counts, and all others are for practice.
      if (mode === "daily") kept.days[seed] ??= tally.score;
      for (const old of Object.keys(kept.days).sort((a, b) => Number(a) - Number(b)).slice(0, -DAYS)) delete kept.days[old];
      kept.rounds++;
      keep?.write(JSON.stringify(kept));
      return broken;
    },
  };
}

/** The seed that everybody has on the same day of the calendar. */
export const seedOfDay = (year: number, month: number, day: number): number => year * 10000 + month * 100 + day;
