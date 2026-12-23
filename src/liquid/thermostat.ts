import { FINEST, GAP, HEAVY, particleOf, type Level } from "./loose";

/** The finest first. Each was compared with the finest by eye: a pour is the same thick mass, but lets go of a wall and of itself a little sooner. */
export const LEVELS: readonly Level[] = [
  FINEST,
  { scale: 1.3, pace: 1, most: 3000 },
  // Steps are longer than a frame of 17 ms, as Safari tells the time in whole ones.
  { scale: 1.6, pace: 2.1, most: 1600 },
  { scale: 1.8, pace: 2.1, most: 1100 },
  // Still larger ones make lumps and leave holes, and save little, as much of the time does not depend on their number.
  { scale: 2, pace: 2.1, most: 800 },
];
/**
 * Milliseconds that loose liquid and its surface may take of a frame of 1/60 s with the smallest particles. A device that
 * needs more is a slow one, on which all the rest takes longer too, so there they get less.
 */
const BUDGET = 12, SLOW_BUDGET = 7;
/** The same on a thread of their own, where nothing else has to fit into the frame but the way to the page and back. */
const APART_BUDGET = 9;
/** Going back to smaller particles needs some room, or it would go to and fro. */
const ROOM = 0.8, SLACK = 1.1;
/** Half of a pocket has to be this many particles deep, or a fast piece throws them through its jelly. */
const DEEP = 2;
/** Fewer particles than this tell more about what all of them share. */
const ENOUGH = 250;
/** How much of what was known before still counts after another frame. */
const KEEP = 0.98;
/**
 * Steps of the hidden pour. The first are slower than later ones as the browser still compiles them. The rest are taken in
 * rounds, of which the fastest counts, since something else can keep the machine busy for a moment.
 */
const WARM_UP = 8, ROUND = 8, TRIALS = WARM_UP + 4 * ROUND;
/** A particle costs this many times as much in a real pour, with walls around it and its surface. */
const REAL = 2.1;
/** For how many particles of a real pour the hidden one counts. */
const TRUST = 10_000;
/**
 * As long as only the hidden pour tells, a computer has to be slower than it must be by this much to lose the smallest
 * particles: when it has just woken up, it seems slow. A phone loses them sooner, as its first cut must not stutter.
 */
const DOUBT = 1.5, TOUCH_DOUBT = 0.7;

/** Everything a thermostat knows. */
export type Report = Pick<Thermostat, "level" | "solving" | "drawing" | "count"> & Readonly<Record<string, unknown>>;

/**
 * Chooses how large the particles of loose liquid are, so that a slow device can keep up. Their size stays while there
 * are any. A short hidden pour tells what a particle costs before the first cut, and real ones correct that.
 */
export class Thermostat {
  /** Chosen by hand, for a test. */
  fixed: Level | null = null;
  level = FINEST;
  /** Whether liquid is on another thread now, where it makes no frame late. */
  isElsewhere = false;
  /** Milliseconds of the last frame with liquid, and particles in it. */
  solving = 0;
  drawing = 0;
  count = 0;
  /** Milliseconds for all particles so far and their number, where older ones count less. */
  private spent = 0;
  private particles = 0;
  /** Whether larger particles would still help the liquid that there is. */
  private canGrow = true;
  private trials = 0;
  private tried = 0;
  /** Whether a real pour has told something. */
  private isSure = false;
  private fastest = Infinity;

  /** `isApart` says that liquid has a thread of its own. */
  constructor(readonly isTouched = false, private readonly isApart = false) {}

  /** For one on another thread. */
  get report(): Report {
    const { fixed: _, isTouched: __, isApart: ___, isElsewhere: ____, ...rest } = this;
    return rest;
  }

  hear(report: Report): void {
    Object.assign(this, report);
  }

  /** Milliseconds for a thousand particles in a frame, or 0 as long as nobody knows. */
  get price(): number {
    return this.particles > 0 ? (1000 * this.spent) / this.particles : 0;
  }

  /** Whether the hidden pour goes on. */
  get tries(): boolean {
    return this.trials < TRIALS;
  }

  /** Says how long a step of the hidden pour took. Some browsers tell only whole milliseconds, so it needs many. */
  tryOut(ms: number, count: number): void {
    if (++this.trials <= WARM_UP) return;
    this.tried += ms;
    if ((this.trials - WARM_UP) % ROUND > 0) return;
    this.fastest = Math.min(this.fastest, this.tried / ROUND);
    this.tried = 0;
    if (this.tries) return;
    this.particles += TRUST;
    this.spent += (TRUST * REAL * this.fastest) / count;
  }

  /** Says how long a step with moving liquid took. A late frame has more to do, for which it is not to blame. */
  solved(ms: number, count: number, dt: number): void {
    Object.assign(this, { solving: ms, drawing: 0, count });
    if (count < ENOUGH) return;
    this.isSure = true;
    this.spent = KEEP * this.spent + ms / Math.max(1, 60 * dt);
    this.particles = KEEP * this.particles + count;
  }

  /** Says how long the picture of that took. */
  drew(ms: number): void {
    this.drawing = ms;
    if (this.count >= ENOUGH) this.spent += ms;
  }

  /** Whether liquid has made the last frame late, and larger particles will help next time. A simpler picture is not the answer then. */
  get isOver(): boolean {
    return !this.isElsewhere && this.count > 0 && this.solving + this.drawing > BUDGET && this.canGrow;
  }

  /** Chooses for so much liquid that could come loose now, out of pockets with this as their smallest radius. */
  choose(volume: number, radius: number): Level {
    const some = LEVELS.filter((level) => level === FINEST || radius >= DEEP * level.scale * GAP), last = some.at(-1)!;
    if (this.fixed) this.level = this.fixed;
    this.canGrow = this.level.scale < last.scale;
    if (this.fixed || this.particles === 0 || volume === 0) return this.level;
    const { scale: now } = this.level;
    const fits = (level: Level) => {
      const count = Math.min(volume / (HEAVY * particleOf(level)), level.most);
      return (count * this.price) / 1000 <= (level === FINEST ? BUDGET * (this.isSure ? 1 : this.isTouched ? TOUCH_DOUBT : DOUBT) : this.isApart ? APART_BUDGET : SLOW_BUDGET) * (level.scale < now ? ROOM : level.scale === now ? SLACK : 1);
    };
    this.level = some.find(fits) ?? last;
    this.canGrow = this.level !== last;
    return this.level;
  }
}
