// When may the reduced model take over? It has to pass a test on the frames that the real solver just computed: a trial
// starts from a watched frame, runs for a few frames beside the solver, and its node error is measured. No oracle is
// needed, because the truth of the last frames is known. The score is the larger of that error and `kappa` times the
// departure from the first state. The threshold comes from calibration hits that were not used for training: the largest
// one for which a wanted share of the hand-overs stayed below 0.004 units.
import { awake, Fast, randomKick, type Stand } from "./reduced.ts";
import { gap, kick, load, type Open, random, type Snapshot } from "./world.ts";

export const LIMIT = 0.004;
const TRIAL = 6;

export class Pilot {
  readonly fast: Fast;
  private readonly trial: Fast;
  private readonly start: Snapshot;
  private readonly shown: Float64Array;
  private age = -1;
  private frames = 0;

  constructor(fast: Fast, start: Snapshot) {
    this.fast = fast;
    this.trial = new Fast(fast.model);
    this.start = start;
    this.shown = new Float64Array(start.x.length);
  }

  /** The jelly got an input, or the solver took it back. */
  reset(): void {
    this.fast.forget();
    this.age = -1;
    this.frames = 0;
  }

  /** After a real frame. Returns the error of a trial that ends here, else null. Then `fast` is ready to take over. */
  see(world: Open): { trial: number; size: number } | null {
    const { fast, trial, shown } = this;
    fast.watch(world, this.start);
    if (this.age >= 0) {
      trial.step();
      this.age++;
    }
    if (this.age !== TRIAL && ++this.frames !== 3) return null;
    fast.correct(world);
    const ended = this.age === TRIAL;
    if (ended) trial.place(shown);
    trial.copy(fast);
    this.age = 0;
    return ended ? { trial: gap(shown, world.pool.x), size: gap(world.pool.x, this.start.x) } : null;
  }
}

export interface Gate {
  readonly threshold: number;
  readonly kappa: number;
  /** Share of the ended trials of the calibration hits that it lets through, and how many of these were good. */
  readonly open: number;
  readonly good: number;
}

export const score = (gate: Gate, seen: { trial: number; size: number }): number => Math.max(seen.trial, gate.kappa * seen.size);

/** `wanted` is the share of hand-overs that must stay within the limit. */
export function calibrate(on: Stand, fast: Fast, wanted = 0.95): Gate {
  const { world, start } = on;
  const HITS = 80, FRAMES = 60;
  const next = random(501), shown = new Float64Array(start.x.length);
  const cases: { trial: number; size: number; worst: number }[] = [];
  const pilot = new Pilot(fast, start);
  load(world, start);
  for (let hit = 0; hit < HITS; hit++) {
    kick(world, randomKick(on, next, 10));
    pilot.reset();
    const going: { run: Fast; at: number }[] = [];
    for (let f = 0; f < FRAMES; f++) {
      awake(world);
      for (const { run, at } of going) {
        run.step();
        run.place(shown);
        cases[at].worst = Math.max(cases[at].worst, gap(shown, world.pool.x));
      }
      const seen = pilot.see(world);
      if (!seen || f > FRAMES - 15) continue;
      const run = new Fast(fast.model);
      run.copy(fast);
      going.push({ run, at: cases.length });
      cases.push({ ...seen, worst: 0 });
    }
  }
  let best: Gate = { threshold: 0, kappa: 0, open: 0, good: 1 };
  for (const kappa of [0, 0.01, 0.02, 0.03, 0.05, 0.08, 0.12, 0.2]) {
    const scored = cases.map((c) => ({ score: Math.max(c.trial, kappa * c.size), fine: c.worst < LIMIT })).sort((a, b) => a.score - b.score);
    let fine = 0;
    scored.forEach((c, i) => {
      if (c.fine) fine++;
      const open = (i + 1) / scored.length, good = fine / (i + 1);
      if (i > 20 && good >= wanted && open > best.open) best = { threshold: c.score, kappa, open, good };
    });
  }
  return best;
}
