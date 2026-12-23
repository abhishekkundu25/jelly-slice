import type { Spot } from "../game/contract";
import { AHEAD, BLADE_FASTEST, BLADE_MEMORY, BLADE_SHARP, BLADE_SLOWEST, ENOUGH, NEAR_MISS, SOON, THINNEST } from "./feel";

/** What the blade can meet, as it looks from the eye. */
export interface Target {
  readonly id: number;
  /** Its middle at the start of the frame, and how far that moves in the frame. */
  readonly x: number;
  readonly y: number;
  readonly dx: number;
  readonly dy: number;
  /** No point of it is farther from the middle. */
  readonly reach: number;
  /** Not to be cut, so that a near miss is none. */
  readonly shy: boolean;
  /** Points spread over its surface as x and y, seen from the middle. */
  outline(): Float32Array;
}

/** A straight cut through a target. */
export interface Slash {
  readonly id: number;
  /** The number of the stroke that makes it. The next one can have begun already when a cut had to wait. */
  readonly stroke: number;
  /** Where the line enters and leaves the target, at the start of the frame. */
  readonly from: Spot;
  readonly to: Spot;
  /** From the way of the blade to that line. It is 0 unless the blade only went over the rim. */
  readonly aside: Spot;
  /** Of the blade, in metres in a real second. */
  readonly speed: number;
}

/** What becomes of what the blade meets. */
export interface Edge {
  /** Makes a cut and returns the pieces, or null if there is none to be made. */
  cut(slash: Slash): readonly Target[] | null;
  /** The blade is over something that it does not cut yet, fast enough to do so. That is told again and again. */
  touch(id: number, at: Spot, speed: number): void;
  /** When it says no, the rest of the way waits for the next frame, in which all of it is seen from where the targets were. */
  mayGoOn(): boolean;
}

/** What the blade has done near a target so far. All places are seen from the middle of that. */
interface Trace {
  /** Where the blade came near. */
  x: number;
  y: number;
  /** The way of the blade when it made this piece. As long as it goes on like that, it does not cut it again. */
  made: Spot | null;
  /** Made by the stroke at hand, so that a near miss does not count. */
  own: boolean;
}

/** A turn by more than about 100 degrees begins a new cut. */
const TURNED = -0.2;
/** So many frames later a cut that had to wait is not made any more. */
const TOO_LATE = 6;
/** How wide a strip of the surface tells where a line enters and leaves, as a part of the reach. */
const STRIP = 0.14;

/** A place of the blade in one of its strokes, and when it was there: 0 is the begin of the frame at hand and 1 its end. */
interface Step extends Spot {
  readonly stroke: number;
  readonly when: number;
  /** How fast the blade was when it got there. */
  readonly speed: number;
}

/**
 * Finds what a stroke cuts. The way of the blade in a frame is compared with where each jelly is at that moment, so
 * nothing is missed, however few points a mouse reports and however fast both are.
 */
export class Blade {
  /** Metres in a real second. */
  speed = 0;
  /** The most that it was lately. */
  private sharp = 0;
  down = false;
  /** How many strokes there have been. */
  stroke = 0;
  at: Spot = { x: 0, y: 0 };
  /** Its way that is not worked out yet, beginning with the last place that is. */
  private way: Step[] = [];
  /** Where it has been since the last frame, and how far that was. */
  private fresh: Omit<Step, "when" | "speed">[] = [];
  private made = 0;
  private readonly lately: { readonly time: number; readonly way: number }[] = [];
  private readonly traces = new Map<number, Trace>();

  start(at: Spot): void {
    // What is left of the stroke before still counts, and is as fast as it was.
    if (!this.pending) {
      this.way = [];
      this.lately.length = 0;
      this.speed = this.sharp = this.made = 0;
    }
    this.down = true;
    this.at = at;
    this.fresh.push({ ...at, stroke: ++this.stroke });
  }

  move(at: Spot): void {
    if (!this.down) return;
    this.fresh.push({ ...at, stroke: this.stroke });
    this.made += Math.hypot(at.x - this.at.x, at.y - this.at.y);
    this.at = at;
  }

  end(): void {
    this.down = false;
  }

  /** Whether there is something to look at in this frame. */
  get active(): boolean {
    return this.down || this.pending;
  }

  /** Whether a part of its way is not worked out yet. */
  private get pending(): boolean {
    return this.fresh.length > 0 || this.way.length > 1;
  }

  /** Goes along the way since the last frame. `dt` is real time. */
  sweep(dt: number, all: Iterable<Target>, edge: Edge): void {
    if (!this.active) return;
    const { way, fresh } = this;
    this.measure(dt);
    fresh.forEach((spot, i) => way.push({ ...spot, when: (i + 1) / fresh.length, speed: this.sharp }));
    this.fresh = [];
    // A blade that stands still is met by what flies.
    if (this.down && way.at(-1)!.when < 1) way.push({ ...this.at, stroke: this.stroke, when: 1, speed: this.sharp });
    const targets = new Map(Array.from(all, (one) => [one.id, one]));
    for (const id of this.traces.keys()) if (!targets.has(id)) this.traces.delete(id);
    let done = 0;
    while (done < way.length - 1 && this.follow(way[done]!, way[done + 1]!, targets, edge)) done++;
    this.way = way.slice(done).map((step) => ({ ...step, when: step.when - 1 })).filter(({ when }) => when > -TOO_LATE);
    if (this.active) return;
    this.way = [];
    this.traces.clear();
  }

  /** Goes along one straight part of the way. Returns whether all of it is done. */
  private follow(from: Step, to: Step, targets: Map<number, Target>, edge: Edge): boolean {
    if (from.stroke !== to.stroke) {
      // Between two strokes the blade was in the air.
      this.traces.clear();
      return true;
    }
    // Those that it meets first come first.
    const met = [...targets.values()].map((target) => ({ target, along: alongOf(target, from, to) })).sort((a, b) => a.along - b.along);
    for (const { target } of met) {
      const slash = this.pass(target, from, to, edge);
      if (!slash) continue;
      if (!edge.mayGoOn()) return false;
      const pieces = edge.cut(slash);
      if (!pieces) continue;
      targets.delete(target.id);
      this.traces.delete(target.id);
      const made = { x: slash.to.x - slash.from.x, y: slash.to.y - slash.from.y };
      for (const piece of pieces) {
        targets.set(piece.id, piece);
        this.traces.set(piece.id, { ...seen(piece, to), made, own: true });
      }
    }
    return true;
  }

  /** The way of the blade in the last moments by the time it took. A mouse can be silent for a frame. */
  private measure(dt: number): void {
    const { lately } = this;
    lately.push({ time: dt, way: this.made });
    this.made = 0;
    let time = 0, sum = 0, i = lately.length;
    while (i > 0 && time < BLADE_MEMORY) (time += lately[--i]!.time), (sum += lately[i]!.way);
    lately.splice(0, i);
    this.speed = time > 0 ? sum / Math.max(time, 1 / 120) : 0;
    this.sharp = Math.max(this.speed, this.sharp * (1 - dt / BLADE_SHARP));
  }

  /** Follows the blade past one target. */
  private pass(target: Target, from: Step, to: Step, edge: Edge): Slash | null {
    const a = seen(target, from), b = seen(target, to), wide = target.reach + NEAR_MISS;
    let trace = this.traces.get(target.id);
    if (distanceTo(a, b) > wide) {
      this.traces.delete(target.id);
      return null;
    }
    if (!trace) this.traces.set(target.id, (trace = { x: a.x, y: a.y, made: null, own: false }));
    const dx = b.x - a.x, dy = b.y - a.y, step = Math.hypot(dx, dy);
    if (step < 1e-6) return null;
    const turned = (x: number, y: number) => x * dx + y * dy < TURNED * Math.hypot(x, y) * step;
    if (trace.made) {
      // The blade itself has to turn. That a piece flies back over it is no new cut.
      const itself = Math.hypot(to.x - from.x, to.y - from.y) > 0.5 * step;
      if (!itself || !turned(trace.made.x, trace.made.y)) return null;
      Object.assign(trace, { ...a, made: null });
    } else if (turned(a.x - trace.x, a.y - trace.y)) Object.assign(trace, a);
    const speed = Math.min(BLADE_FASTEST, to.speed);
    if (speed < BLADE_SLOWEST) return null;
    const line = lineThrough(target, trace, b, trace.own ? -THINNEST : target.shy ? 0 : NEAR_MISS);
    if (!line) return null;
    const { near, far, long } = line, wideAcross = far - near, share = (reach: number) => (Math.min(reach, far) - Math.max(0, near)) / wideAcross;
    if (share(long) < ENOUGH || (long < far && share(long + speed * AHEAD) < SOON)) {
      if (share(long) > 0) edge.touch(target.id, { x: to.x, y: to.y }, speed);
      return null;
    }
    const { x, y } = target, spot = (t: number): Spot => ({ x: x + line.x + line.ux * t, y: y + line.y + line.uy * t });
    return { id: target.id, stroke: to.stroke, from: spot(near), to: spot(far), aside: { x: line.x - trace.x, y: line.y - trace.y }, speed };
  }
}

/** A place of the blade as seen from the middle of a target at that moment. */
const seen = ({ x, y, dx, dy }: Target, at: Step): { x: number; y: number } => ({ x: at.x - x - dx * at.when, y: at.y - y - dy * at.when });

const alongOf = ({ x, y }: Target, from: Spot, to: Spot): number => (x - from.x) * (to.x - from.x) + (y - from.y) * (to.y - from.y);

/** How near the way from `a` to `b` comes to 0. */
function distanceTo(a: Spot, b: Spot): number {
  const dx = b.x - a.x, dy = b.y - a.y, square = dx * dx + dy * dy;
  const t = square > 0 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / square)) : 0;
  return Math.hypot(a.x + t * dx, a.y + t * dy);
}

/**
 * The line from `a` to `b`, moved so far that it cuts off a good part of the target. `near` and `far` are where it enters
 * and leaves, seen from `a`. Null if it goes by with more than `miss` between them, or if below zero, less deep than that part
 * of the width.
 */
function lineThrough(target: Target, a: Spot, b: Spot, miss: number): { x: number; y: number; ux: number; uy: number; near: number; far: number; long: number } | null {
  const long = Math.hypot(b.x - a.x, b.y - a.y);
  if (long < 1e-3) return null;
  const ux = (b.x - a.x) / long, uy = (b.y - a.y) / long, points = target.outline();
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const off = (points[i + 1]! - a.y) * ux - (points[i]! - a.x) * uy;
    if (off < low) low = off;
    if (off > high) high = off;
  }
  const width = high - low, slack = miss < 0 ? miss * 0.5 * width : miss;
  if (!(width > 0) || low > slack || high < -slack) return null;
  const off = Math.max(low + THINNEST * width, Math.min(high - THINNEST * width, 0)), strip = STRIP * target.reach;
  let near = Infinity, far = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i]! - a.x, y = points[i + 1]! - a.y;
    if (Math.abs(y * ux - x * uy - off) > strip) continue;
    const t = x * ux + y * uy;
    if (t < near) near = t;
    if (t > far) far = t;
  }
  return far - near > 1e-3 ? { x: a.x - uy * off, y: a.y + ux * off, ux, uy, near, far, long } : null;
}
