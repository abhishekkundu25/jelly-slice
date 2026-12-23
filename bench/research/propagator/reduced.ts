// Idea A as a program: a reduced model of the solver's own frame map, learned from runs of the solver.
//
// The state s = (x, v, creep) of a settled jelly that got a kick is written as s = s0 + Pᵀ (scale z). One frame is
//   z' = L z + Q q(z),   x = x0 + Dᵀ z + Eᵀ K q(z),
// where q(z) are the products of pairs of the leading coordinates. Everything about contacts, damping and the order of
// the sweep enters through the data only.
import type { Material, MouldId } from "../../../src/core/types.ts";
import {
  apply, applyTransposed, axpy, cholesky, dot, fromRows, gram, type Matrix, multiply, principal, row, solveCholesky, symmetricEigen, transpose, zeros,
} from "./linalg.ts";
import { FRAME, type Kick, kick, load, only, type Open, random, save, settled, type Snapshot } from "./world.ts";

/** Brings velocity and creep strain to the scale of a displacement. */
const SPEED = 1 / 25, STRAIN = 0.2;
/** From bench/reference/physics/contacts.ts, which does not export them. */
const TOUCHING = 0.001, FILM_TIME = 0.8;

export interface Options {
  readonly modes: number;
  /** How many leading coordinates enter the products. 0 gives a linear model. */
  readonly products: number;
  /** Rank to which the quadratic part of the decoder is cut. */
  readonly bend: number;
  readonly runs: number;
  readonly frames: number;
  /** Strongest training kick, in units per second. */
  readonly speed: number;
  readonly seed: number;
  /** Kicks in a row before the jelly is put back into its first state. More than 1 trains on a worn foot too. */
  readonly row: number;
}

export const DEFAULTS: Options = { modes: 128, products: 16, bend: 16, runs: 300, frames: 60, speed: 10, seed: 11, row: 1 };

/** A settled jelly whose sleep is switched off, ready to be kicked again and again from the same state. */
export interface Stand {
  readonly world: Open;
  readonly start: Snapshot;
}

export function stand(id: MouldId, material: Partial<Material> = {}): Stand {
  const world = settled(id, 2.5, material);
  for (let f = 0; f < 60; f++) awake(world);
  return { world, start: save(world) };
}

/** One frame of the reference without letting it fall asleep. */
export function awake(world: Open): void {
  only(world).quietTime = 0;
  world.step(FRAME);
}

/** A push of random strength, direction and width somewhere on the jelly. */
export function randomKick({ start }: Stand, next: () => number, speed: number): Kick {
  const at = 3 * Math.floor((next() * start.x.length) / 3);
  const u = [next() - 0.5, 0.7 * (next() - 0.5), next() - 0.5];
  const size = (speed * Math.sqrt(next())) / Math.hypot(...u);
  return {
    center: [start.x[at], Math.max(0.3, start.x[at + 1]), start.x[at + 2]], radius: 0.35 + 1.3 * next(),
    velocity: [size * u[0], size * u[1], size * u[2]],
  };
}

/** Departure of the pool from the settled state, in scaled units. */
export function encodeState({ pool }: Open, start: Snapshot, out: Float64Array): Float64Array {
  const n = start.x.length;
  for (let i = 0; i < n; i++) {
    out[i] = pool.x[i] - start.x[i];
    out[n + i] = pool.v[i] * SPEED;
  }
  for (let i = 0; i < start.creep.length; i++) out[2 * n + i] = (pool.creep[i] - start.creep[i]) * STRAIN;
  return out;
}

export interface Model {
  readonly options: Options;
  readonly size: number;
  readonly x0: Float64Array;
  /** modes × state, orthonormal rows. */
  readonly basis: Matrix;
  readonly scale: Float64Array;
  /** modes × (modes + pairs) */
  readonly step: Float64Array;
  /** (modes + bend) × 3 nodes, single precision, and the map from pairs to the `bend` extra coordinates. */
  readonly shapes: Float32Array;
  readonly bending: Float64Array;
  readonly bend: number;
}

export function pairs(z: Float64Array, products: number, out: Float64Array, at: number): void {
  for (let i = 0; i < products; i++) for (let j = i; j < products; j++) out[at++] = z[i] * z[j];
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** Everything recorded from the training runs, for up to `modes` modes. */
export interface Runs {
  readonly options: Options;
  readonly basis: Matrix;
  /** (runs × frames) × modes */
  readonly coordinates: Matrix;
  /** (runs × frames) × 3 nodes */
  readonly positions: Float32Array;
}

export function collect(on: Stand, options: Options): Runs {
  const { world, start } = on;
  const { runs, frames } = options;
  const n = start.x.length, state = new Float64Array(2 * n + start.creep.length);
  // The stride shares no factor with the frames of a run, so that every moment after a kick is sampled.
  let every = Math.max(1, Math.round((runs * frames) / 1500));
  while (every > 1 && gcd(every, frames) > 1) every++;
  const visit = (see: (at: number) => void) => {
    const next = random(options.seed);
    for (let r = 0; r < runs; r++) {
      if (r % options.row === 0) load(world, start);
      kick(world, randomKick(on, next, options.speed));
      for (let f = 0; f < frames; f++) {
        awake(world);
        encodeState(world, start, state);
        see(r * frames + f);
      }
    }
  };
  const sample: Float64Array[] = [];
  const positions = new Float32Array(runs * frames * n);
  visit((at) => {
    if (at % every === 0) sample.push(state.slice());
    for (let o = 0; o < n; o++) positions[at * n + o] = state[o];
  });
  const { basis } = principal(sample, options.modes);
  const coordinates = zeros(runs * frames, basis.rows);
  visit((at) => coordinates.data.set(apply(basis, state), at * basis.rows));
  return { options, basis, coordinates, positions };
}

export function train(on: Stand, options: Options = DEFAULTS, record = collect(on, options)): Model {
  const { start } = on;
  const { products } = options, { runs, frames } = record.options;
  const n = start.x.length, size = 2 * n + start.creep.length;
  const known = record.basis.rows, m = Math.min(options.modes, known);
  const basis: Matrix = { rows: m, cols: size, data: record.basis.data.subarray(0, m * size) };
  const coordinates = zeros(runs * frames, m);
  for (let i = 0; i < coordinates.rows; i++) coordinates.data.set(row(record.coordinates, i).subarray(0, m), i * m);
  const p = Math.min(products, m), wide = m + (p * (p + 1)) / 2;
  const scale = new Float64Array(m);
  for (let i = 0; i < coordinates.rows; i++) for (let k = 0; k < m; k++) scale[k] = Math.max(scale[k], Math.abs(coordinates.data[i * m + k]));
  for (let k = 0; k < m; k++) scale[k] = Math.max(scale[k], 1e-3 * scale[0]);

  const features = zeros(runs * frames, wide);
  for (let i = 0; i < features.rows; i++) {
    const out = row(features, i);
    for (let k = 0; k < m; k++) out[k] = coordinates.data[i * m + k] / scale[k];
    pairs(out, p, out, m);
  }
  // Frame map: every state but the last of a run predicts the next one.
  const from: ArrayLike<number>[] = [], to: ArrayLike<number>[] = [];
  for (let i = 0; i < features.rows; i++) {
    if (i % frames === frames - 1) continue;
    from.push(row(features, i));
    to.push(row(features, i + 1).subarray(0, m));
  }
  const step = transpose(fit(fromRows(from), fromRows(to), m));

  // Decoder: the modes give the linear part, the products explain some of what is left.
  const wanted = zeros(wide - m, n);
  const inverse = wide > m ? normalFactor(features, m) : null;
  if (inverse) {
    const target = zeros(wide, n), left = new Float64Array(n);
    for (let i = 0; i < features.rows; i++) {
      left.set(record.positions.subarray(i * n, (i + 1) * n));
      for (let k = 0; k < m; k++) axpy(-coordinates.data[i * m + k], row(basis, k).subarray(0, n), left);
      const w = row(features, i);
      for (let k = 0; k < wide; k++) axpy(w[k], left, row(target, k));
    }
    const column = new Float64Array(wide);
    for (let o = 0; o < n; o++) {
      for (let k = 0; k < wide; k++) column[k] = target.data[k * n + o];
      solveCholesky(inverse, column);
      for (let k = m; k < wide; k++) wanted.data[(k - m) * n + o] = column[k];
    }
  }
  const bend = Math.min(options.bend, wanted.rows);
  const shapes = new Float32Array((m + bend) * n);
  for (let k = 0; k < m; k++) for (let o = 0; o < n; o++) shapes[k * n + o] = scale[k] * basis.data[k * size + o];
  const bending = new Float64Array(bend * wanted.rows);
  if (bend > 0) {
    const { vectors } = symmetricEigen(gram(wanted));
    const few: Matrix = { rows: bend, cols: wanted.rows, data: vectors.data.slice(0, bend * wanted.rows) };
    bending.set(few.data);
    shapes.set(multiply(few, wanted).data, m * n);
  }
  return { options: { ...options, modes: m, products: p }, size, x0: start.x.slice(), basis, scale, step: step.data, shapes, bending, bend };
}

/** The normal matrix of the features. The linear ones are penalised less, so that products stay a correction. */
function normalFactor(features: Matrix, linear: number): Matrix {
  const normal = gram(transpose(features));
  let mean = 0;
  for (let k = 0; k < linear; k++) mean += normal.data[k * normal.cols + k] / linear;
  for (let k = 0; k < normal.rows; k++) normal.data[k * normal.cols + k] += 1e-6 * mean * (k < linear ? 0.01 : 1);
  return cholesky(normal);
}

function fit(a: Matrix, b: Matrix, linear: number): Matrix {
  const l = normalFactor(a, linear);
  const right = transpose(multiply(transpose(a), b));
  for (let i = 0; i < right.rows; i++) solveCholesky(l, row(right, i));
  return transpose(right);
}

/** Frames over which the defect of the reduced step is averaged. */
const WATCHED = 8;

/** The reduced jelly at run time. */
export class Fast {
  readonly model: Model;
  readonly z: Float64Array;
  private readonly wide: Float64Array;
  private readonly next: Float64Array;
  private readonly state: Float64Array;
  private readonly moved: Float32Array;
  /** What the modes cannot show at take-over. It is carried along unchanged. */
  private readonly rest: Float64Array;
  /** Mean defect of the reduced step over the last watched frames. */
  private readonly bias: Float64Array;
  private readonly seen: Float64Array[] = [];

  constructor(model: Model) {
    const { modes, products } = model.options;
    this.model = model;
    this.wide = new Float64Array(modes + (products * (products + 1)) / 2);
    this.z = this.wide.subarray(0, modes);
    this.next = new Float64Array(modes);
    this.state = new Float64Array(model.size);
    this.moved = new Float32Array(model.x0.length);
    this.rest = new Float64Array(model.size);
    this.bias = new Float64Array(modes);
  }

  /** Takes the state of the real solver, as far as the modes can show it. */
  read(world: Open, start: Snapshot): void {
    const { basis, scale } = this.model;
    this.rest.fill(0);
    this.bias.fill(0);
    apply(basis, encodeState(world, start, this.state), this.next);
    for (let k = 0; k < scale.length; k++) this.next[k] /= scale[k];
    this.set(this.next);
  }

  /** The jelly got an input: the frames watched so far say nothing about those to come. */
  forget(): void {
    this.seen.length = 0;
  }

  /** Looks at a frame of the real solver. */
  watch(world: Open, start: Snapshot): void {
    this.read(world, start);
    this.seen.push(this.z.slice());
    if (this.seen.length > WATCHED + 1) this.seen.shift();
  }

  /**
   * Gets ready to go on from the frame just watched. A jelly that was hit stands on a foot that slipped, so its rest
   * state is not the trained one. The leftover of the projection holds the part of the shift outside the modes. The mean
   * defect of the step holds the part inside.
   */
  correct(world: Open): void {
    const { basis, scale, x0 } = this.model;
    const { seen, rest, bias, state } = this;
    const now = seen[seen.length - 1], n = x0.length;
    const defect = new Float64Array(bias.length);
    for (let i = 1; i < seen.length; i++) {
      this.set(seen[i - 1]);
      this.step();
      for (let k = 0; k < bias.length; k++) defect[k] += (seen[i][k] - this.z[k]) / (seen.length - 1);
    }
    this.set(now);
    const shown = new Float64Array(n);
    this.place(shown);
    applyTransposed(basis, now.map((value, k) => value * scale[k]), rest);
    for (let i = 0; i < rest.length; i++) rest[i] = i < n ? world.pool.x[i] - shown[i] : state[i] - rest[i];
    bias.set(defect);
  }

  /** Takes over from another reduced jelly of the same model. */
  copy(other: Fast): void {
    this.rest.set(other.rest);
    this.bias.set(other.bias);
    this.set(other.z);
  }

  /** Continues from known coordinates. */
  set(z: Float64Array): void {
    this.z.set(z);
    pairs(this.z, this.model.options.products, this.wide, this.z.length);
  }

  /** One frame. */
  step(): void {
    const { wide, next, bias, model } = this;
    const w = wide.length;
    for (let k = 0; k < next.length; k++) next[k] = bias[k] + dot(model.step.subarray(k * w, (k + 1) * w), wide);
    this.set(next);
  }

  /** Node positions. */
  place(out: Float32Array | Float64Array): void {
    const { shapes, bending, bend, x0 } = this.model;
    const { z, wide, moved, rest } = this;
    const m = z.length, n = x0.length, extra = wide.length - m;
    const weight = (k: number) => (k < m ? z[k] : dot(bending.subarray((k - m) * extra, (k - m + 1) * extra), wide.subarray(m)));
    moved.fill(0);
    // Four shapes at a time keeps the sums in registers.
    for (let k = 0; k < m + bend; k += 4) {
      const a = weight(k), b = k + 1 < m + bend ? weight(k + 1) : 0, c = k + 2 < m + bend ? weight(k + 2) : 0, d = k + 3 < m + bend ? weight(k + 3) : 0;
      const p = k * n, q = p + n, r = q + n, s = r + n;
      if (k + 3 < m + bend) for (let o = 0; o < n; o++) moved[o] += a * shapes[p + o] + b * shapes[q + o] + c * shapes[r + o] + d * shapes[s + o];
      else for (let o = 0; o < n; o++) moved[o] += a * shapes[p + o] + (b && b * shapes[q + o]) + (c && c * shapes[r + o]) + (d && d * shapes[s + o]);
    }
    for (let o = 0; o < n; o++) out[o] = x0[o] + rest[o] + moved[o];
  }

  /**
   * Gives the state back to the real solver after `elapsed` seconds. Its contact points kept their anchors. The film
   * under those that still touch went on growing, at the rate the solver has for it.
   */
  write(world: Open, start: Snapshot, elapsed: number): void {
    const { pool } = world, body = only(world);
    const { basis, scale } = this.model, { state, rest } = this;
    const n = start.x.length;
    applyTransposed(basis, this.z.map((value, k) => value * scale[k]), state);
    this.place(pool.x);
    for (let i = 0; i < n; i++) pool.v[i] = (state[n + i] + rest[n + i]) / SPEED;
    for (let i = 0; i < start.creep.length; i++) pool.creep[i] = start.creep[i] + (state[2 * n + i] + rest[2 * n + i]) / STRAIN;
    for (let i = 0; i < pool.tableGrip.length; i++) {
      if (!(pool.tableGrip[i] > 0)) continue;
      let height = 0;
      for (let k = 0; k < 8; k++) height += pool.contactWeight[8 * i + k] * pool.x[3 * pool.cells[8 * pool.contactCell[i] + k] + 1];
      if (height <= TOUCHING) pool.tableGrip[i] = Math.min(1, pool.tableGrip[i] + elapsed / FILM_TIME);
    }
    // The next step takes whatever differs in the public velocity for a push.
    body.position.set(pool.x);
    body.velocity.set(pool.v);
    body.wake();
  }
}
