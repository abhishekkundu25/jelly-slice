// Usage: node bench/research/propagator/frozen-remainder.ts
// The falsifying experiment of docs/research/prior-art.md, section 6. One reference substep is S(u) = a u + n(u), with u
// the departure from rest and a the exact Jacobian of S there. The linear part is advanced exactly, substep by substep.
// The remainder n is evaluated a few times per frame at the method's own state and held or extrapolated in between.
// This is exponential time differencing applied to the solver. The foot is nailed down.
// Cost is not measured here: a u is taken as a difference of two sweeps, which is exact enough and slow.
import { type Clamped, clamped, restore, sweep, TAU } from "./clamped.ts";
import { gap, type Kick } from "./world.ts";
import type { MouldId } from "../../../src/core/types.ts";

const FRAMES = 140, SECOND = 70;

export class Split {
  readonly jelly: Clamped;
  readonly size: number;
  private readonly n: number;
  private readonly still: Float64Array;

  constructor(jelly: Clamped) {
    this.jelly = jelly;
    this.n = jelly.x.length;
    this.size = 2 * this.n + jelly.creep.length;
    // What little the settled state still moves belongs to the origin, not to the remainder.
    this.still = new Float64Array(this.size);
    this.still = this.full(new Float64Array(this.size));
  }

  read(out = new Float64Array(this.size)): Float64Array {
    const { pool, x, creep } = this.jelly, { n } = this;
    for (let i = 0; i < n; i++) {
      out[i] = pool.x[i] - x[i];
      out[n + i] = pool.v[i] * TAU;
    }
    for (let i = 0; i < creep.length; i++) out[2 * n + i] = pool.creep[i] - creep[i];
    return out;
  }

  /** S(u), one substep of the reference. */
  full(u: Float64Array, scale = 1): Float64Array {
    const { pool, x, creep } = this.jelly, { n } = this;
    for (let i = 0; i < n; i++) {
      pool.x[i] = x[i] + scale * u[i];
      pool.v[i] = (scale * u[n + i]) / TAU;
    }
    for (let i = 0; i < creep.length; i++) pool.creep[i] = creep[i] + scale * u[2 * n + i];
    sweep(this.jelly, TAU);
    const out = this.read();
    for (let i = 0; i < out.length; i++) out[i] -= this.still[i];
    return out;
  }

  /** a u */
  linear(u: Float64Array): Float64Array {
    let most = 1e-30;
    for (const value of u) most = Math.max(most, Math.abs(value));
    const h = 1e-5 / most;
    const plus = this.full(u, h), minus = this.full(u, -h);
    for (let i = 0; i < plus.length; i++) plus[i] = (plus[i] - minus[i]) / (2 * h);
    return plus;
  }
}

/** Weights that continue the last `order` evaluations, `spacing` substeps apart, by `ahead` substeps. */
export function weights(order: number, spacing: number, ahead: number): number[] {
  const t = ahead / spacing;
  return order === 1 ? [1] : order === 2 ? [1 + t, -t] : [((t + 1) * (t + 2)) / 2, -t * (t + 2), (t * (t + 1)) / 2];
}

if (process.argv[1].endsWith("frozen-remainder.ts")) {
  const table: { [name: string]: { [method: string]: string } } = {};
  for (const id of ["pudding", "dome"] as MouldId[]) {
    const split = new Split(clamped(id));
    const { x } = split.jelly;
    for (const speed of [1, 9]) {
      const push: Kick = { center: [0, 1.4, 0], radius: 1.6, velocity: [speed, 0, speed / 3] };
      restore(split.jelly, [push]);
      const start = split.read();
      const boost = start.map((value, i) => (i >= x.length && i < 2 * x.length ? value : 0));
      const play = (frame: (u: Float64Array) => Float64Array): Float64Array[] => {
        let u: Float64Array = start.slice();
        const track: Float64Array[] = [];
        for (let f = 0; f < FRAMES; f++) {
          if (f === SECOND) u = u.map((value, i) => value + boost[i]);
          u = frame(u);
          track.push(u.slice(0, x.length));
        }
        return track;
      };
      const truth = play((u) => {
        for (let j = 0; j < 12; j++) u = split.full(u);
        return u;
      });
      const line: { [method: string]: string } = { "largest motion": Math.max(...truth.map((p) => gap(p, new Float64Array(p.length)))).toFixed(4) };
      const error = (track: Float64Array[]) => {
        const worst = Math.max(...track.map((p, f) => (p.every((value) => Math.abs(value) < 10) ? gap(p, truth[f]) : Infinity)));
        return worst < 10 ? worst.toFixed(4) : "unstable";
      };
      line["linear only"] = error(play((u) => {
        for (let j = 0; j < 12; j++) u = split.linear(u);
        return u;
      }));
      for (const [count, order] of [[1, 1], [2, 1], [3, 1], [3, 2], [3, 3], [4, 2], [6, 1], [6, 2], [6, 3], [12, 1]]) {
        const spacing = 12 / count;
        let past: Float64Array[] = [];
        line[`${count} per frame, order ${order}`] = error(play((u) => {
          for (let j = 0; j < 12; j++) {
            const au = split.linear(u);
            if (j % spacing === 0) past = [split.full(u).map((value, i) => value - au[i]), ...past].slice(0, order);
            const w = weights(past.length, spacing, j % spacing);
            for (let i = 0; i < au.length; i++) for (let k = 0; k < past.length; k++) au[i] += w[k] * past[k][i];
            u = au;
            if (!(Math.abs(u[0]) < 1e6)) break;
          }
          return u;
        }));
      }
      table[`${id}, kick ${speed}`] = line;
    }
  }
  console.log("Largest node error against the reference over two kicks, by evaluations of the remainder per frame");
  const names = Object.keys(Object.values(table)[0]);
  console.table(Object.fromEntries(names.map((name) => [name, Object.fromEntries(Object.entries(table).map(([k, line]) => [k, line[name]]))])));
}

