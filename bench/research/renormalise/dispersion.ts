// Usage: node bench/research/renormalise/dispersion.ts
// What one Gauss-Seidel sweep per substep does to a plane wave in endless jelly, without simulating any.
//
// Around rest the step is linear, and a wave exp(i k x) stays a wave. All cells then have the same stress up to a
// phase, and the sweep becomes one small linear system: the stress of a cell follows from the predicted places of
// its corners, minus what the cells before it in the order have already corrected.
import { stiffnessOf } from "../../reference/physics/material.ts";
import { lawOf, REFERENCE_CELL, renormalised, SUBSTEP, type Law, type Rule } from "./solver/couplings.ts";

type Complex = readonly [number, number];
const times = (a: Complex, b: Complex): Complex => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];

/** A dense complex matrix, row by row, as real and imaginary parts. */
class Matrix {
  readonly re: Float64Array;
  readonly im: Float64Array;
  readonly rows: number;
  readonly columns: number;

  constructor(rows: number, columns: number) {
    this.rows = rows;
    this.columns = columns;
    this.re = new Float64Array(rows * columns);
    this.im = new Float64Array(rows * columns);
  }

  add(i: number, j: number, [re, im]: Complex): void {
    this.re[i * this.columns + j] += re;
    this.im[i * this.columns + j] += im;
  }

  get(i: number, j: number): Complex {
    return [this.re[i * this.columns + j], this.im[i * this.columns + j]];
  }

  times(other: Matrix): Matrix {
    const out = new Matrix(this.rows, other.columns);
    for (let i = 0; i < this.rows; i++) for (let k = 0; k < this.columns; k++) {
      const a = this.get(i, k);
      if (a[0] || a[1]) for (let j = 0; j < other.columns; j++) out.add(i, j, times(a, other.get(k, j)));
    }
    return out;
  }

  /** Solves this * X = right by elimination with row pivots. */
  solve(right: Matrix): Matrix {
    const n = this.rows, m = right.columns, a = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => this.get(i, j)), ...Array.from({ length: m }, (_, j) => right.get(i, j))]);
    for (let c = 0; c < n; c++) {
      let pivot = c;
      for (let i = c; i < n; i++) if (Math.hypot(...a[i][c]) > Math.hypot(...a[pivot][c])) pivot = i;
      [a[c], a[pivot]] = [a[pivot], a[c]];
      const [x, y] = a[c][c], size = x * x + y * y, inverse: Complex = [x / size, -y / size];
      for (let j = c; j < n + m; j++) a[c][j] = times(a[c][j], inverse);
      for (let i = 0; i < n; i++) {
        const f = a[i][c];
        if (i === c || (!f[0] && !f[1])) continue;
        for (let j = c; j < n + m; j++) {
          const p = times(f, a[c][j]);
          a[i][j] = [a[i][j][0] - p[0], a[i][j][1] - p[1]];
        }
      }
    }
    const out = new Matrix(n, m);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) out.add(i, j, a[i][n + j]);
    return out;
  }
}

/** Offsets of the corners of a cell. */
const CORNERS = Array.from({ length: 8 }, (_, c) => [c & 1, (c >> 1) & 1, c >> 2] as const);
/** Signs of the seven modes at each corner: three gradients, then the hourglasses uv, uw, vw and uvw. */
const MODES = CORNERS.map((o) => {
  const [u, v, w] = o.map((x) => 2 * x - 1);
  return [u, v, w, u * v, u * w, v * w, u * v * w];
});
const STRAINS = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]] as const;

/**
 * The matrix that takes a wave through one step. The state is the place, the velocity and the creep strain:
 * three, three and six numbers. `wave` is the phase per cell along each axis. Density is 1.
 */
export function stepMatrix(law: Law, h: number, dt: number, wave: readonly number[]): Matrix {
  const phase = (o: readonly number[]): Complex => {
    const a = o[0] * wave[0] + o[1] * wave[1] + o[2] * wave[2];
    return [Math.cos(a), Math.sin(a)];
  };
  const g = 1 / (4 * h), light = 1 / h ** 3, w = 8 * light, load = dt * dt * h ** 3 * law.stiffening;
  const { shear, bulk } = law, viscous = (2 * law.viscosity) / dt, stiff = (2 * law.hourglassViscosity) / dt, delayed = 2 * law.slow;
  const softStiff = (2 * law.softeningViscosity) / law.softeningStep;
  // The entries of `cellTable` for a lattice of full cells.
  const wide = law.solidBending > 0, finer = REFERENCE_CELL / h;
  const fair = wide ? (1 + (law.softeningStep / dt / finer) ** 2 / law.stiffening) / 2 : 1;
  const bending = wide ? law.solidBending * (1 - finer ** 2) + law.bending * finer ** 2 : law.bending;
  const beta = load * w * g * g * fair, den = 1 + beta * (2 * shear + softStiff + delayed);
  const q = 4 * g * g * load;
  const bend = [bending, bending, bending, law.warping].map((b) => (q * b) / (1 + q * w * b * (shear + softStiff)));

  // A cell answers the 21 modes of its corners, their former values and its creep strain with 21 corrections.
  const now = new Matrix(21, 21), before = new Matrix(21, 21), crept = new Matrix(21, 6);
  const at = (mode: number, axis: number) => 3 * mode + axis;
  const share = (beta * bulk) / (den + 3 * beta * bulk);
  /** Adds stress P[axis][column] caused by a mode, after the relief that the volume term takes. */
  const respond = (into: Matrix, cause: number, stress: readonly (readonly number[])[]) => {
    const trace = stress[0][0] + stress[1][1] + stress[2][2];
    for (let axis = 0; axis < 3; axis++) for (let column = 0; column < 3; column++) {
      into.add(at(column, axis), cause, [((stress[axis][column] - (axis === column ? share * trace : 0)) * load * g) / den, 0]);
    }
  };
  const table = (f: (axis: number, column: number) => number) => [0, 1, 2].map((a) => [0, 1, 2].map((c) => f(a, c)));
  for (let axis = 0; axis < 3; axis++) for (let column = 0; column < 3; column++) {
    const own = (a: number, c: number) => +(a === axis && c === column), same = +(axis === column);
    const strain = (a: number, c: number) => (own(a, c) + own(c, a)) / 2;
    respond(now, at(column, axis), table((a, c) => g * ((2 * shear + viscous + delayed) * strain(a, c) + (a === c ? (bulk - shear) * same : 0))));
    respond(before, at(column, axis), table((a, c) => -g * viscous * strain(a, c)));
  }
  STRAINS.forEach(([a, b], s) => respond(crept, s, table((i, j) => -delayed * +((i === a && j === b) || (i === b && j === a)))));
  for (let m = 0; m < 4; m++) for (let axis = 0; axis < 3; axis++) {
    now.add(at(3 + m, axis), at(3 + m, axis), [bend[m] * (shear + stiff), 0]);
    before.add(at(3 + m, axis), at(3 + m, axis), [-bend[m] * stiff, 0]);
  }

  // Corner places to modes, and corrections back to a node, from the cells around it.
  const read = new Matrix(21, 3), earlier = new Matrix(21, 21), all = new Matrix(3, 21);
  CORNERS.forEach((o, c) => {
    for (let m = 0; m < 7; m++) for (let axis = 0; axis < 3; axis++) {
      const p = phase(o);
      read.add(at(m, axis), axis, [MODES[c][m] * p[0], MODES[c][m] * p[1]]);
      const back = phase(o.map((x) => -x));
      all.add(axis, at(m, axis), [-light * MODES[c][m] * back[0], -light * MODES[c][m] * back[1]]);
    }
    // The node at corner c of this cell is corner d of the cell at offset o - d. It came first if it lies behind.
    CORNERS.forEach((p, d) => {
      const [i, j, k] = [0, 1, 2].map((a) => o[a] - p[a]);
      if (!(k < 0 || (k === 0 && (j < 0 || (j === 0 && i < 0))))) return;
      const [re, im] = phase([i, j, k]);
      for (let m = 0; m < 7; m++) for (let n = 0; n < 7; n++) for (let axis = 0; axis < 3; axis++) {
        const s = -light * MODES[c][m] * MODES[d][n];
        earlier.add(at(m, axis), at(n, axis), [s * re, s * im]);
      }
    });
  });

  // answer = now (read x* + earlier answer) + before read x + crept creep
  const system = now.times(earlier);
  for (let i = 0; i < system.re.length; i++) (system.re[i] *= -1), (system.im[i] *= -1);
  for (let i = 0; i < 21; i++) system.add(i, i, [1, 0]);
  const start = new Matrix(21, 12);
  const onNow = now.times(read), onBefore = before.times(read);
  for (let i = 0; i < 21; i++) {
    for (let axis = 0; axis < 3; axis++) {
      const a = onNow.get(i, axis), b = onBefore.get(i, axis);
      start.add(i, axis, [a[0] + b[0], a[1] + b[1]]);
      start.add(i, 3 + axis, [a[0] * dt, a[1] * dt]);
    }
    for (let s = 0; s < 6; s++) start.add(i, 6 + s, crept.get(i, s));
  }
  const answer = system.solve(start);
  const moved = all.times(answer);
  const seen = earlier.times(answer);
  const out = new Matrix(12, 12);
  for (let axis = 0; axis < 3; axis++) {
    out.add(axis, axis, [1, 0]);
    out.add(axis, 3 + axis, [dt, 0]);
    out.add(3 + axis, 3 + axis, [1, 0]);
    for (let j = 0; j < 12; j++) {
      const m = moved.get(axis, j);
      out.add(axis, j, m);
      out.add(3 + axis, j, [m[0] / dt, m[1] / dt]);
    }
  }
  // The creep strain follows the strain that the cell saw when its turn came.
  const follow = dt / law.creepTime;
  STRAINS.forEach(([a, b], s) => {
    out.add(6 + s, 6 + s, [1 - follow, 0]);
    for (const [column, axis] of [[a, b], [b, a]]) {
      const half = (follow * g) / 2;
      for (let j = 0; j < 12; j++) {
        const e = seen.get(at(column, axis), j);
        const r = j < 3 && j === axis ? read.get(at(column, axis), axis) : j >= 3 && j < 6 && j - 3 === axis ? read.get(at(column, axis), axis).map((x) => x * dt) : [0, 0];
        out.add(6 + s, j, [half * (e[0] + r[0]), half * (e[1] + r[1])]);
      }
    }
  });
  return out;
}

export interface Wave {
  /** Angular frequency and decay per second. */
  readonly omega: number;
  readonly decay: number;
}

/** The wave of the step matrix nearest to a guess, by inverse iteration. */
export function waveOf(step: Matrix, dt: number, guess: Wave, direction: readonly number[]): Wave {
  let value: Complex = [Math.exp(-guess.decay * dt) * Math.cos(guess.omega * dt), Math.exp(-guess.decay * dt) * Math.sin(guess.omega * dt)];
  let vector = new Matrix(12, 1);
  for (let a = 0; a < 3; a++) {
    vector.add(a, 0, [direction[a], 0]);
    vector.add(3 + a, 0, [0, guess.omega * direction[a]]);
  }
  for (let n = 0; n < 12; n++) {
    const shifted = new Matrix(12, 12);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) shifted.add(i, j, step.get(i, j));
    for (let i = 0; i < 12; i++) shifted.add(i, i, [-value[0] * (1 + 1e-10), -value[1]]);
    const next = shifted.solve(vector);
    let size = 0;
    for (let i = 0; i < 12; i++) size = Math.max(size, Math.hypot(...next.get(i, 0)));
    const unit = new Matrix(12, 1);
    for (let i = 0; i < 12; i++) unit.add(i, 0, next.get(i, 0).map((x) => x / size) as unknown as Complex);
    const moved = step.times(unit);
    let top: Complex = [0, 0], bottom = 0;
    for (let i = 0; i < 12; i++) {
      const [a, b] = unit.get(i, 0), p = times([a, -b], moved.get(i, 0));
      top = [top[0] + p[0], top[1] + p[1]];
      bottom += a * a + b * b;
    }
    value = [top[0] / bottom, top[1] / bottom];
    vector = unit;
  }
  return { omega: Math.abs(Math.atan2(value[1], value[0])) / dt, decay: -Math.log(Math.hypot(...value)) / dt };
}

/** A shear wave of the given length that runs along `along` and sways along `sway`. */
export function shearWave(law: Law, h: number, dt: number, length: number, along: readonly number[], sway: readonly number[]): Wave {
  const k = (2 * Math.PI) / length, size = Math.hypot(...along);
  const omega = k * Math.sqrt(law.shear + law.slow);
  return waveOf(stepMatrix(law, h, dt, along.map((a) => (k * h * a) / size)), dt, { omega, decay: (omega * omega * dt) / 2 + law.viscosity * k * k / 2 }, sway);
}

if (process.argv[1] === import.meta.filename) {
  const WAYS: [string, number[], number[]][] = [["x, sways y", [1, 0, 0], [0, 1, 0]], ["y, sways x", [0, 1, 0], [1, 0, 0]], ["y, sways z", [0, 1, 0], [0, 0, 1]], ["z, sways x", [0, 0, 1], [1, 0, 0]], ["xy, sways -xy", [1, 1, 0], [0.7071, -0.7071, 0]]];
  const rows: object[] = [];
  const material = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };
  for (const [firmness, damping] of [[0.1, 0], [0.4, 0.25], [0.7, 0], [1, 0], [1, 0.7]]) for (const [name, along, sway] of WAYS) {
    stiffnessOf({ firmness, damping, tearStretch: 2 }, material);
    const cell = (rule: Rule, factor: number, steps: number) => {
      const h = factor * REFERENCE_CELL, dt = steps * SUBSTEP;
      return shearWave(rule(material, h, dt), h, dt, 4.4, along, sway);
    };
    const a = cell(lawOf, 1, 1);
    const row: Record<string, unknown> = { firmness, damping, wave: name, "ideal, no damping": ((2 * Math.PI / 4.4) * Math.sqrt(material.shear)).toFixed(2), reference: `${a.omega.toFixed(2)} ${a.decay.toFixed(2)}` };
    for (const [label, rule, factor, steps] of [["same constants", lawOf, 2, 2], ["2h 2dt", renormalised, 2, 2], ["2h dt", renormalised, 2, 1], ["3h 3dt", renormalised, 3, 3]] as const) {
      const b = cell(rule, factor, steps);
      row[label] = `${(b.omega / a.omega).toFixed(2)} ${(b.decay / a.decay).toFixed(2)}`;
    }
    rows.push(row);
  }
  console.table(rows);
}
