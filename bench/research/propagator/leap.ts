// Leaping: some substeps of the reference are replaced by an extrapolation of the ones before.
//
// Design. For a mode of the elastic part one reference substep reads x(j+1) = nu (2 x(j) - x(j-1)) with 0 < nu < 1: the
// prediction 2 x(j) - x(j-1), shrunk by the implicit sweep. nu = 1 is infinitely slow motion, nu = 0 infinitely stiff.
// After `inner` real substeps a leap over `skip` more is a fixed combination of the positions x(-1) ... x(inner). Its
// weights are found once: exact for motion that is a polynomial of degree `order` in time, and otherwise as close to
// the reference as possible for the worst nu. No jelly and no scene enters.
//
// Limit. After a real substeps every component of a mode is a polynomial of degree a in nu. Starting at rest from
// x = 1, slow modes need x(a+b) = 1 - (1 - nu) n (n + 1) / 2 + ..., n = a + b, so the polynomial has slope n (n + 1) / 2
// at nu = 1. By Markov's inequality one that stays within 1 on [0, 1] has slope at most 2 a². Hence n (n + 1) <= 4 a²:
// no combination that keeps every mode within its starting amplitude skips more than about half of the sweeps.
import type { ToolCollider } from "../../../src/core/types.ts";
import { TAU } from "./clamped.ts";
import type { Body, Open } from "./world.ts";

export interface Leap {
  readonly inner: number;
  readonly skip: number;
  /** Weights of x(-1) ... x(inner) in the new position, and in the last move (velocity times tau). */
  readonly position: Float64Array;
  readonly move: Float64Array;
  /** Position weights of the design that is exact to one degree less. The difference estimates the error. */
  readonly lower: Float64Array;
}

function history(nu: number, x: number, move: number, count: number): number[] {
  const out = [x - move, x];
  for (let j = 0; j < count; j++) out.push(nu * (2 * out[out.length - 1] - out[out.length - 2]));
  return out;
}

/** Gauss elimination with pivoting. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    [a[i], a[p]] = [a[p], a[i]];
    [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const s = a[r][i] / a[i][i];
      for (let c = i; c < n; c++) a[r][c] -= s * a[i][c];
      b[r] -= s * b[i];
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) b[i] -= a[i][c] * b[c];
    b[i] /= a[i][i];
  }
  return b;
}

const NUS = [...Array.from({ length: 120 }, (_, i) => 1 - 10 ** (-6 + (4.5 * i) / 119)), ...Array.from({ length: 200 }, (_, i) => 0.968 * (1 - i / 199))];

/** Minimax fit by repeated weighted least squares (Lawson 1961). */
function weights(inner: number, skip: number, order: number, moves: boolean): Float64Array {
  const count = inner + 2, total = inner + skip;
  const rows: number[][] = [], wanted: number[] = [], scale: number[] = [];
  for (const nu of NUS) {
    const s = Math.sqrt(1 - nu);
    for (const [x, move] of [[1 / s, 0], [0, 1]]) {
      const h = history(nu, x, move, total);
      const unit = moves ? 1 : s;
      rows.push(h.slice(0, count).map((value) => value * unit));
      wanted.push((h[total + 1] - (moves ? h[total] : 0)) * unit);
      scale.push((0.05 + 1 - nu) ** -0.25);
    }
  }
  const size = count + order + 1;
  let share = rows.map(() => 1 / rows.length), out: number[] = [];
  for (let turn = 0; turn < 200; turn++) {
    const a = Array.from({ length: size }, () => new Array<number>(size).fill(0)), b = new Array<number>(size).fill(0);
    rows.forEach((r, i) => {
      const w = share[i] * scale[i] ** 2;
      for (let p = 0; p < count; p++) {
        for (let q = 0; q < count; q++) a[p][q] += w * r[p] * r[q];
        b[p] += w * r[p] * wanted[i];
      }
    });
    for (let d = 0; d <= order; d++) {
      for (let p = 0; p < count; p++) a[p][count + d] = a[count + d][p] = (p - 1) ** d;
      b[count + d] = total ** d - (moves ? (total - 1) ** d : 0);
    }
    out = solve(a, b).slice(0, count);
    share = share.map((w, i) => w * (Math.abs(rows[i].reduce((sum, value, p) => sum + value * out[p], -wanted[i])) * scale[i] + 1e-9));
    const sum = share.reduce((p, q) => p + q, 0);
    share = share.map((w) => w / sum);
  }
  return Float64Array.from(out);
}

export const design = (inner: number, skip: number, order: number): Leap => ({
  inner, skip, position: weights(inner, skip, order, false), move: weights(inner, skip, order, true), lower: weights(inner, skip, order - 1, false),
});

/** Largest growth per cycle over all nu. Stable if it does not exceed 1. */
export function growth({ inner, position, move }: Leap): number {
  let worst = 0;
  for (const nu of NUS) {
    const [p, q] = [[1, 0], [0, 1]].map(([x, m]) => history(nu, x, m, inner));
    const at = (w: Float64Array, h: number[]) => w.reduce((sum, value, i) => sum + value * h[i], 0);
    const [a, b, c, d] = [at(position, p), at(position, q), at(move, p), at(move, q)];
    const half = (a + d) / 2, disc = half * half - (a * d - b * c);
    worst = Math.max(worst, disc >= 0 ? Math.abs(half) + Math.sqrt(disc) : Math.sqrt(a * d - b * c));
  }
  return worst;
}

interface Inside {
  substep(remaining: number): void;
  list: Body[];
  tools: readonly ToolCollider[];
  contacts: { table: Uint32Array; tableCount: number; toolContact: Uint32Array; toolCount: number };
  grabs: { grabs: Map<number, { handle: number[]; target: readonly number[]; held: { node: number; body: Body }[] }> };
}

export interface Tally {
  real: number;
  skipped: number;
}

/**
 * Lets a world leap. A leap is refused, and the substeps are done, when the two designs disagree by more than
 * `tolerance` at any free node, or when more than `changes` contact points took or lost hold of the table since the
 * last leap or are about to. Nodes in contact move on with their last velocity, because contacts are not modes.
 */
export function leaping(world: Open, leap: Leap, tolerance: number, changes: number): Tally {
  const inside = world as unknown as Inside;
  const substep = inside.substep.bind(world);
  const tally: Tally = { real: 0, skipped: 0 };
  const { inner, skip, position, move, lower } = leap;
  const past: Float64Array[] = [];
  let at = 0, refuse = false, creep = new Float64Array(0), grip = new Float64Array(0), held = new Uint8Array(0), first = new Float64Array(0);

  inside.substep = (remaining: number) => {
    const { pool } = world, { x, v } = pool;
    if (at > 0 && past[0].length !== x.length) at = 0;
    if (at === 0) {
      // A leap moves standing points by a hair, which is enough to keep a jelly awake for ever.
      refuse = inside.list.length === 0 || inside.list.every((body) => body.quietTime > 0.1);
      if (past.length === 0) for (let i = 0; i < inner + 2; i++) past.push(new Float64Array(0));
      if (past[0].length !== x.length) past.forEach((_, i) => (past[i] = new Float64Array(x.length)));
      for (let o = 0; o < x.length; o++) past[0][o] = x[o] - TAU * v[o];
      past[1].set(x);
      if (first.length !== pool.tableGrip.length) first = new Float64Array(pool.tableGrip.length);
      first.set(pool.tableGrip);
    }
    if (at < inner) {
      if (at === inner - 1) {
        if (creep.length !== pool.creep.length) creep = new Float64Array(pool.creep.length);
        if (grip.length !== pool.tableGrip.length) grip = new Float64Array(pool.tableGrip.length);
        creep.set(pool.creep);
        grip.set(pool.tableGrip);
      }
      substep(remaining);
      tally.real++;
      past[at + 2].set(x);
    } else {
      if (at === inner) refuse ||= !jump(remaining);
      if (refuse) {
        substep(remaining);
        tally.real++;
      } else tally.skipped++;
    }
    at = (at + 1) % (inner + skip);
  };

  const jump = (remaining: number): boolean => {
    const { pool } = world, { x, v } = pool, { contacts } = inside;
    let changed = 0;
    for (let i = 0; i < first.length; i++) if (first[i] > 0 !== pool.tableGrip[i] > 0) changed++;
    // Points that would touch down during the leap count too.
    for (let i = 0; i < contacts.tableCount && changed <= changes; i++) {
      const point = contacts.table[i];
      if (pool.tableGrip[point] > 0) continue;
      let height = 0, fall = 0;
      for (let k = 0; k < 8; k++) {
        const w = pool.contactWeight[8 * point + k], o = 3 * pool.cells[8 * pool.contactCell[point] + k] + 1;
        height += w * x[o];
        fall += w * v[o];
      }
      if (height > 0.001 && height + skip * TAU * fall < 0.001) changed++;
    }
    if (changed > changes) return false;
    if (held.length !== x.length / 3) held = new Uint8Array(x.length / 3);
    held.fill(0);
    const hold = (point: number) => {
      for (let k = 0; k < 8; k++) held[pool.cells[8 * pool.contactCell[point] + k]] = 1;
    };
    for (let i = 0; i < contacts.tableCount; i++) {
      const point = contacts.table[i];
      if (pool.tableGrip[point] > 0 || pool.contactPoint[3 * point + 1] < 0.002) hold(point);
    }
    for (let i = 0; i < contacts.toolCount; i++) hold(contacts.toolContact[i]);
    for (let o = 0; o < x.length; o++) {
      if (held[(o / 3) | 0]) continue;
      let gap = 0;
      for (let i = 0; i < past.length; i++) gap += (position[i] - lower[i]) * past[i][o];
      if (!(Math.abs(gap) <= tolerance)) return false;
    }
    const last = past[inner + 1], before = past[inner];
    for (let o = 0; o < x.length; o++) {
      if (held[(o / 3) | 0]) {
        x[o] = last[o] + skip * (last[o] - before[o]);
        continue;
      }
      let place = 0, step = 0;
      for (let i = 0; i < past.length; i++) {
        place += position[i] * past[i][o];
        step += move[i] * past[i][o];
      }
      x[o] = place;
      v[o] = step / TAU;
    }
    for (let i = 0; i < creep.length; i++) pool.creep[i] += skip * (pool.creep[i] - creep[i]);
    for (let i = 0; i < grip.length; i++) {
      if (pool.tableGrip[i] > 0) pool.tableGrip[i] = Math.min(1, Math.max(1e-9, pool.tableGrip[i] + skip * (pool.tableGrip[i] - grip[i])));
    }
    for (const { handle, target } of inside.grabs.grabs.values()) {
      const share = Math.min(1, (skip * TAU) / Math.max(TAU, remaining));
      for (let k = 0; k < 3; k++) handle[k] += (target[k] - handle[k]) * share;
    }
    return true;
  };
  return tally;
}
