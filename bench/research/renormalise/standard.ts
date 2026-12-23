// The Lookalike standard: would a fair person who sees one jelly at a time call both the same jelly?
// The limits below were committed before anything was measured against them. See docs/research/renormalise.md, section 2.
import type { BodyState } from "../../../src/core/types.ts";
import { deformSurface } from "../../reference/deform.ts";
import { centre, FRAME, only, random, type Engine, type Scene } from "./scenes.ts";

/** Screen pixels per unit of length: 1440x900, the camera of the app where it starts, at the middle of the table. */
export const PIXELS = 450 / Math.tan((14 * Math.PI) / 180) / 6.87;

export const LIMITS = {
  /** Share of the frequency. About the least change of speed that people can tell. */
  frequency: 0.06,
  /** Share of the decay rate. A change of 15% moves the envelope of a wobble by at most 15% / e = 6% of its start. */
  decay: 0.15,
  /** Share of the largest motion, by which its peak may differ, but never less than `peakLeast`. */
  peak: 0.1,
  peakLeast: 3 / PIXELS,
  /** Resting height, width and lean, as a share of the height. */
  rest: 0.02,
  /** Share of the time until nothing visible moves, but never less than `calmLeast` seconds. */
  calm: 0.15,
  calmLeast: 0.15,
  /** Mean distance of the held skin from where the reference has it, and difference in greatest stretch, as a share of the way of the hand. */
  hand: 0.05,
  /** Seconds between the first touches of the table. */
  touch: 1.01 * FRAME,
  /** Where it ends up: a share of the way it went, but never less than `slideLeast`. */
  slide: 0.1,
  slideLeast: 0.02,
  /** Root mean square distance on the screen over all of the skin and all frames, and in the worst frame. */
  pixels: 5,
  worstPixels: 15,
  /** Root mean square angle between the normals of the skin, in degrees. Glossy highlights show it. */
  normals: 3,
  /** For crowds: difference of the means, in standard deviations of single runs of the reference. */
  crowd: 0.5,
} as const;

/** A motion that ends below this is not looked at as a wobble. */
const VISIBLE = 4 / PIXELS;
/** Every so many vertices of the skin are followed. */
const STRIDE = 5;

export interface Track {
  /** Place and normal of the followed vertices in every frame. */
  readonly place: readonly Float32Array[];
  readonly normal: readonly Float32Array[];
  /** The same vertices at rest. */
  readonly rest: Float32Array;
}

export function record(scene: Scene, engine: Engine, nudge = 0): Track {
  const { physics } = engine;
  Object.assign(physics.material, scene.material);
  const play = scene.start(engine);
  const body = only(physics);
  shake(body, nudge);
  const size = body.shape.surface.rest.length;
  const surface = { position: new Float32Array(size), normal: new Float32Array(size) };
  const place: Float32Array[] = [], normal: Float32Array[] = [];
  for (let frame = 0; frame < scene.frames; frame++) {
    play.act?.(frame);
    physics.step(FRAME);
    // Looked up each time, because a solver may go on with another lattice.
    const now = only(physics);
    deformSurface(now.shape, now.position, surface);
    place.push(thin(surface.position));
    normal.push(thin(surface.normal));
  }
  return { place, normal, rest: thin(body.shape.surface.rest) };
}

function shake(body: BodyState, nudge: number, seed = 1): void {
  const next = random(seed);
  if (nudge) for (let i = 0; i < body.velocity.length; i++) body.velocity[i] += nudge * (2 * next() - 1);
}

function thin(all: Float32Array): Float32Array {
  const out = new Float32Array(3 * Math.ceil(all.length / 3 / STRIDE));
  for (let v = 0; v < out.length / 3; v++) for (let k = 0; k < 3; k++) out[3 * v + k] = all[3 * STRIDE * v + k];
  return out;
}

/** What people watch in a jelly: how it sways along and across the push, how high and how wide it is. */
const SIGNALS = ["sway", "side sway", "height", "width"] as const;

function signalsOf({ place, rest }: Track, way: readonly [number, number] = [1, 0]): Record<(typeof SIGNALS)[number], Float64Array> {
  const count = rest.length / 3;
  let tall = 0;
  for (let v = 0; v < count; v++) tall = Math.max(tall, rest[3 * v + 1]);
  const top: number[] = [], foot: number[] = [], belt: number[] = [];
  for (let v = 0; v < count; v++) {
    const y = rest[3 * v + 1] / tall;
    if (y > 0.8) top.push(v);
    if (y < 0.15) foot.push(v);
    if (y > 0.3 && y < 0.7) belt.push(v);
  }
  const length = Math.hypot(...way) || 1, a = way[0] / length || 0, b = way[1] / length || 0;
  const [ax, az] = a || b ? [a, b] : [1, 0];
  const mean = (p: Float32Array, set: readonly number[], k: number) => set.reduce((sum, v) => sum + p[3 * v + k], 0) / set.length;
  const each = (measure: (p: Float32Array) => number) => Float64Array.from(place, measure);
  const lean = (p: Float32Array, k: number) => mean(p, top, k) - mean(p, foot, k);
  return {
    sway: each((p) => ax * lean(p, 0) + az * lean(p, 2)),
    "side sway": each((p) => ax * lean(p, 2) - az * lean(p, 0)),
    height: each((p) => mean(p, top, 1)),
    width: each((p) => {
      const x = mean(p, belt, 0), z = mean(p, belt, 2);
      return belt.reduce((sum, v) => sum + Math.hypot(p[3 * v] - x, p[3 * v + 2] - z), 0) / belt.length;
    }),
  };
}

export interface Wobble {
  readonly frequency: number;
  readonly decay: number;
  /** Share of the motion that one damped wave explains. */
  readonly explained: number;
}

/** The damped wave that fits a signal best, next to a constant and a slow creep back. */
export function fitWobble(signal: Float64Array, from: number, frames = 75): Wobble {
  const y = signal.subarray(from, Math.min(signal.length, from + frames));
  const mean = y.reduce((sum, v) => sum + v, 0) / y.length;
  const total = y.reduce((sum, v) => sum + (v - mean) ** 2, 0);
  const left = (f: number, d: number) => residual(y, [
    () => 1, (t) => Math.exp(-3 * t), (t) => Math.exp(-d * t) * Math.cos(2 * Math.PI * f * t), (t) => Math.exp(-d * t) * Math.sin(2 * Math.PI * f * t),
  ]);
  let best = [4, 4], least = Infinity;
  for (let f = 1.5; f < 16; f *= 1.06) for (let d = 0.3; d < 40; d *= 1.4) {
    const r = left(f, d);
    if (r < least) (least = r), (best = [f, d]);
  }
  for (let size = 0.1; size > 1e-4; size /= 2) for (let again = true; again;) {
    again = false;
    for (const [i, s] of [[0, 1 + size], [0, 1 / (1 + size)], [1, 1 + 2 * size], [1, 1 / (1 + 2 * size)]] as const) {
      const next = best.slice();
      next[i] *= s;
      const r = left(next[0], next[1]);
      if (r < least * (1 - 1e-9)) (least = r), (best = next), (again = true);
    }
  }
  return { frequency: best[0], decay: best[1], explained: total > 0 ? 1 - least / total : 0 };
}

/** Sum of squares that no mixture of the shapes explains, by Gram-Schmidt. */
function residual(y: Float64Array, shapes: readonly ((t: number) => number)[]): number {
  const done: Float64Array[] = [];
  const left = y.slice();
  for (const shape of shapes) {
    const s = Float64Array.from(y, (_, i) => shape(i * FRAME));
    for (const d of done) take(s, d);
    const size = Math.sqrt(s.reduce((sum, v) => sum + v * v, 0));
    if (size < 1e-9) continue;
    for (let i = 0; i < s.length; i++) s[i] /= size;
    done.push(s);
    take(left, s);
  }
  return left.reduce((sum, v) => sum + v * v, 0);
}

function take(from: Float64Array, unit: Float64Array): void {
  let dot = 0;
  for (let i = 0; i < from.length; i++) dot += from[i] * unit[i];
  for (let i = 0; i < from.length; i++) from[i] -= dot * unit[i];
}

export interface Finding {
  readonly quantity: string;
  readonly reference: number;
  readonly other: number;
  /** How far apart they are, as a share of the limit. Above 1 fails. */
  readonly share: number;
}

const extent = (s: Float64Array) => s.reduce((m, v) => [Math.min(m[0], v), Math.max(m[1], v)], [Infinity, -Infinity]);

/** Holds a run of a lone jelly against the run of the reference with the same input. */
export function judge(scene: Scene, reference: Track, other: Track): Finding[] {
  const out: Finding[] = [];
  const add = (quantity: string, a: number, b: number, limit: number, gap = Math.abs(a - b)) => out.push({ quantity, reference: a, other: b, share: gap / limit });
  const one = signalsOf(reference, scene.way), two = signalsOf(other, scene.way);
  const last = scene.frames - 1;
  const tall = one.height[last];
  const free = scene.action === "drop" ? touchOf(reference) + 2 : scene.free + 2;

  for (const name of SIGNALS) {
    const a = one[name], b = two[name];
    const tail = extent(a.subarray(free));
    if (tail[1] - tail[0] > VISIBLE) {
      const wave = fitWobble(a, free), other = fitWobble(b, free);
      if (wave.explained > 0.9) {
        add(`${name}: frequency`, wave.frequency, other.frequency, LIMITS.frequency * wave.frequency);
        add(`${name}: decay`, wave.decay, other.decay, LIMITS.decay * wave.decay);
      }
    }
    const [low, high] = extent(a), [low2, high2] = extent(b);
    const limit = Math.max(LIMITS.peakLeast, LIMITS.peak * (high - low));
    add(`${name}: highest`, high, high2, limit);
    add(`${name}: lowest`, low, low2, limit);
    add(`${name}: at rest`, a[last], b[last], LIMITS.rest * tall);
  }

  const calm = calmOf(reference);
  add("time to rest", calm, calmOf(other), Math.max(LIMITS.calmLeast, LIMITS.calm * (calm - scene.free * FRAME)));
  add("first touch", touchOf(reference) * FRAME, touchOf(other) * FRAME, LIMITS.touch);

  const [start, end, end2] = [reference.place[0], reference.place[last], other.place[last]].map(centre);
  const way = Math.hypot(end[0] - start[0], end[2] - start[2]);
  add("place at the end", way, Math.hypot(end2[0] - start[0], end2[2] - start[2]), Math.max(LIMITS.slideLeast, LIMITS.slide * way), Math.hypot(end[0] - end2[0], end[2] - end2[2]));

  if (scene.hand) {
    const { point, from, until, travel } = scene.hand;
    const held: number[] = [], standing: number[] = [];
    for (let o = 0; o < reference.rest.length; o += 3) {
      const [x, y, z] = [0, 1, 2].map((k) => reference.place[from - 1][o + k] - point[k]);
      if (Math.hypot(x, y, z) < 0.3) held.push(o);
      if (reference.rest[o + 1] < 0.1) standing.push(o);
    }
    const at = (p: Float32Array, set: readonly number[]) => [0, 1, 2].map((k) => set.reduce((sum, o) => sum + p[o + k], 0) / set.length);
    const apart = (t: Track, f: number) => {
      const a = at(t.place[f], held), b = at(t.place[f], standing);
      return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    };
    let sum = 0, long = 0, long2 = 0;
    for (let f = from; f < until; f++) {
      const a = at(reference.place[f], held), b = at(other.place[f], held);
      sum += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / (until - from);
      long = Math.max(long, apart(reference, f));
      long2 = Math.max(long2, apart(other, f));
    }
    add("follows the hand", 0, sum, LIMITS.hand * travel);
    add("greatest stretch", long, long2, LIMITS.hand * travel);
  }

  let square = 0, turn = 0, worst = 0;
  for (let f = 0; f <= last; f++) {
    const [p, q, n, m] = [reference.place[f], other.place[f], reference.normal[f], other.normal[f]];
    let here = 0;
    for (let o = 0; o < p.length; o += 3) {
      here += (p[o] - q[o]) ** 2 + (p[o + 1] - q[o + 1]) ** 2 + (p[o + 2] - q[o + 2]) ** 2;
      turn += Math.acos(Math.min(1, n[o] * m[o] + n[o + 1] * m[o + 1] + n[o + 2] * m[o + 2])) ** 2;
    }
    here /= p.length / 3;
    square += here;
    worst = Math.max(worst, here);
  }
  add("pixels", 0, PIXELS * Math.sqrt(square / (last + 1)), LIMITS.pixels);
  add("pixels, worst frame", 0, PIXELS * Math.sqrt(worst), LIMITS.worstPixels);
  add("normals", 0, (Math.sqrt(turn / (last + 1) / (reference.rest.length / 3)) * 180) / Math.PI, LIMITS.normals);
  return out;
}

/** The first frame in which the lowest point reaches the table. */
function touchOf({ place }: Track): number {
  return Math.max(0, place.findIndex((p) => {
    for (let o = 1; o < p.length; o += 3) if (p[o] < 0.01) return true;
    return false;
  }));
}

/** Seconds until all of the skin stays within two pixels of where it ends. */
function calmOf({ place }: Track): number {
  const end = place.at(-1)!;
  for (let f = place.length - 1; f >= 0; f--) {
    for (let o = 0; o < end.length; o += 3) {
      if (Math.hypot(place[f][o] - end[o], place[f][o + 1] - end[o + 1], place[f][o + 2] - end[o + 2]) > 2 / PIXELS) return (f + 1) * FRAME;
    }
  }
  return 0;
}

/** What one sees of a run with many pieces, whose details no two runs share. */
export type Summary = Readonly<Record<string, number>>;

export function summarise(scene: Scene, engine: Engine, seed: number): Summary {
  const { physics } = engine;
  Object.assign(physics.material, scene.material);
  const play = scene.start(engine);
  let i = 0;
  // A nudge that no player could avoid giving.
  for (const body of physics.bodies.values()) shake(body, 0.01, 1000 * seed + i++);
  let calm = 0, highest = 0, widest = 0;
  const half = { top: 0, spread: 0 };
  const look = () => {
    let top = 0, total = 0;
    const middle = [0, 0], centres = [...physics.bodies.values()].map((body) => ({ at: centre(body.position), size: body.shape.volume }));
    for (const { position } of physics.bodies.values()) for (let o = 1; o < position.length; o += 3) top = Math.max(top, position[o]);
    for (const { at, size } of centres) (total += size), (middle[0] += size * at[0]), (middle[1] += size * at[2]);
    const spread = Math.sqrt(centres.reduce((sum, { at, size }) => sum + size * ((at[0] - middle[0] / total) ** 2 + (at[2] - middle[1] / total) ** 2), 0) / total);
    return { top, spread };
  };
  for (let frame = 0; frame < scene.frames; frame++) {
    play.act?.(frame);
    physics.step(FRAME);
    let energy = 0, count = 0;
    for (const { velocity } of physics.bodies.values()) {
      for (const v of velocity) energy += v * v;
      count += velocity.length / 3;
    }
    if (Math.sqrt(energy / count) > 0.15) calm = (frame + 1) * FRAME;
    const { top, spread } = look();
    if (frame > scene.free) (highest = Math.max(highest, top)), (widest = Math.max(widest, spread));
    if (frame === scene.free + 30) Object.assign(half, { top, spread });
  }
  const end = look();
  const biggest = Math.max(...[...physics.bodies.values()].map((body) => body.shape.volume));
  return {
    pieces: physics.bodies.size, "largest piece": biggest, "greatest height": highest, "greatest spread": widest,
    "height after 0.5 s": half.top, "spread after 0.5 s": half.spread, "height at the end": end.top, "spread at the end": end.spread, "time to rest": calm,
  };
}

/** Compares the means of two ensembles. A difference that is too small to see passes too. */
export function judgeCrowd(reference: readonly Summary[], other: readonly Summary[]): Finding[] {
  const mean = (runs: readonly Summary[], name: string) => runs.reduce((sum, run) => sum + run[name], 0) / runs.length;
  return Object.keys(reference[0]).map((quantity) => {
    const a = mean(reference, quantity), b = mean(other, quantity);
    const deviation = Math.sqrt(reference.reduce((sum, run) => sum + (run[quantity] - a) ** 2, 0) / (reference.length - 1));
    const unseen = quantity === "time to rest" ? Math.max(LIMITS.calmLeast, LIMITS.calm * a) : LIMITS.rest * Math.abs(a);
    return { quantity, reference: a, other: b, share: Math.abs(a - b) / Math.max(LIMITS.crowd * deviation, unseen) };
  });
}

/** Runs of each ensemble. The means are then known to a quarter of a standard deviation. */
export const RUNS = 32;
