import type { Spot } from "../game/contract";

/** Seconds that a place of the blade stays to be seen. */
export const LIFE = 0.15;
/** It goes so many times faster once the blade has left, or has just cut something: what hangs in the cut is worth more. */
const HASTE = 2.6;
/** Seconds of that after a cut. */
const CLEARS = 0.16;
/** Metres after which it ends anyway. */
const LONGEST = 5.5;
/** Points along the trail that is drawn. */
export const SAMPLES = 36;
/** What a point of the trail is: x, y, how wide it is from 0 to 1, and how far from the tip from 0 to 1. */
export const NUMBERS = 4;
/** The part of the trail over which it comes to a point at the tip. */
const TIP = 0.16;

interface Mark extends Spot {
  age: number;
}

/** Where the blade was in the last moments, as a smooth line that is sharp at its tip. */
export class Trail {
  readonly points = new Float32Array(NUMBERS * SAMPLES);
  /** Metres in a second, over the last moments. */
  speed = 0;
  down = false;
  /** The newest first. */
  private marks: Mark[] = [];
  private fresh: Spot[] = [];
  private clears = 0;

  start(at: Spot): void {
    this.marks = [];
    this.fresh = [at];
    this.down = true;
    this.speed = this.clears = 0;
  }

  move(at: Spot): void {
    if (this.down) this.fresh.push(at);
  }

  end(): void {
    this.down = false;
  }

  /** Something was cut, so the light over it makes room. The tip stays bright. */
  clear(): void {
    this.clears = CLEARS;
  }

  get tip(): Spot | null {
    return this.marks[0] ?? null;
  }

  /** The place of it that is nearest to a spot. */
  nearest({ x, y }: Spot): Spot | null {
    const { marks } = this;
    let best: Spot | null = marks[0] ?? null, least = best ? Math.hypot(best.x - x, best.y - y) : Infinity;
    for (let i = 1; i < marks.length; i++) {
      const a = marks[i - 1]!, b = marks[i]!, dx = b.x - a.x, dy = b.y - a.y, square = dx * dx + dy * dy;
      const t = square > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / square)) : 0, spot = { x: a.x + t * dx, y: a.y + t * dy };
      const far = Math.hypot(spot.x - x, spot.y - y);
      if (far < least) (least = far), (best = spot);
    }
    return best && { x: best.x, y: best.y };
  }

  /** Goes on by `dt` seconds and writes `points`. Returns how many there are. */
  update(dt: number): number {
    const { fresh } = this, pace = this.down && this.clears <= 0 ? 1 : HASTE;
    this.clears -= dt;
    for (const mark of this.marks) mark.age += pace * dt;
    // What came since the last picture is spread over the time between the two.
    fresh.forEach(({ x, y }, i) => this.marks.unshift({ x, y, age: (dt * (fresh.length - 1 - i)) / fresh.length }));
    this.fresh = [];
    while (this.marks.length > 0 && this.marks.at(-1)!.age > LIFE && (this.marks.length > 1 || !this.down)) this.marks.pop();
    const { marks } = this, ways = [0];
    for (let i = 1; i < marks.length; i++) ways.push(ways[i - 1]! + Math.hypot(marks[i]!.x - marks[i - 1]!.x, marks[i]!.y - marks[i - 1]!.y));
    const all = ways.at(-1)!, long = Math.min(all, LONGEST);
    this.speed = marks.length > 1 ? all / Math.max(marks.at(-1)!.age / pace, 1 / 60) : 0;
    if (long < 0.02) return 0;

    for (let k = 0, i = 0; k < SAMPLES; k++) {
      // More of them near the tip, where the line changes most.
      const u = (k / (SAMPLES - 1)) ** 1.4, at = u * long;
      while (i < marks.length - 2 && ways[i + 1]! < at) i++;
      const b = marks[i]!, c = marks[i + 1]!, a = marks[i - 1] ?? b, d = marks[i + 2] ?? c, step = ways[i + 1]! - ways[i]!, t = step > 0 ? Math.min(1, (at - ways[i]!) / step) : 0;
      const old = Math.max(u, (b.age + (c.age - b.age) * t) / LIFE);
      this.points[NUMBERS * k] = between(a.x, b.x, c.x, d.x, t);
      this.points[NUMBERS * k + 1] = between(a.y, b.y, c.y, d.y, t);
      this.points[NUMBERS * k + 2] = Math.min(1, u / TIP) ** 0.75 * Math.max(0, 1 - old) ** 0.8;
      this.points[NUMBERS * k + 3] = u;
    }
    return SAMPLES;
  }
}

/** A smooth way from `b` to `c`, with `a` before and `d` after them. */
const between = (a: number, b: number, c: number, d: number, t: number): number =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
