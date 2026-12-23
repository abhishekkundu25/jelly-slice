// Small dense linear algebra, row-major Float64Array. Only what the experiments need.

export interface Matrix {
  readonly rows: number;
  readonly cols: number;
  readonly data: Float64Array;
}

export const zeros = (rows: number, cols: number): Matrix => ({ rows, cols, data: new Float64Array(rows * cols) });
export const row = (m: Matrix, i: number) => m.data.subarray(i * m.cols, (i + 1) * m.cols);

export function fromRows(rows: readonly ArrayLike<number>[]): Matrix {
  const m = zeros(rows.length, rows[0].length);
  rows.forEach((r, i) => m.data.set(r, i * m.cols));
  return m;
}

export function dot(a: Float64Array, b: Float64Array): number {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0;
  const n = a.length, end = n - (n % 4);
  let i = 0;
  for (; i < end; i += 4) {
    s0 += a[i] * b[i];
    s1 += a[i + 1] * b[i + 1];
    s2 += a[i + 2] * b[i + 2];
    s3 += a[i + 3] * b[i + 3];
  }
  for (; i < n; i++) s0 += a[i] * b[i];
  return s0 + s1 + s2 + s3;
}

/** y += s x */
export function axpy(s: number, x: Float64Array, y: Float64Array): void {
  for (let i = 0; i < x.length; i++) y[i] += s * x[i];
}

export function transpose(a: Matrix): Matrix {
  const t = zeros(a.cols, a.rows);
  for (let i = 0; i < a.rows; i++) for (let j = 0; j < a.cols; j++) t.data[j * t.cols + i] = a.data[i * a.cols + j];
  return t;
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  const c = zeros(a.rows, b.cols);
  for (let i = 0; i < a.rows; i++) {
    const out = row(c, i);
    for (let k = 0; k < a.cols; k++) {
      const s = a.data[i * a.cols + k];
      if (s !== 0) axpy(s, row(b, k), out);
    }
  }
  return c;
}

/** a aᵀ */
export function gram(a: Matrix): Matrix {
  const g = zeros(a.rows, a.rows);
  for (let i = 0; i < a.rows; i++) {
    for (let j = 0; j <= i; j++) g.data[i * a.rows + j] = g.data[j * a.rows + i] = dot(row(a, i), row(a, j));
  }
  return g;
}

export function apply(a: Matrix, x: Float64Array, out: Float64Array = new Float64Array(a.rows)): Float64Array {
  for (let i = 0; i < a.rows; i++) out[i] = dot(row(a, i), x);
  return out;
}

/** aᵀ x */
export function applyTransposed(a: Matrix, x: Float64Array, out: Float64Array = new Float64Array(a.cols)): Float64Array {
  out.fill(0);
  for (let i = 0; i < a.rows; i++) axpy(x[i], row(a, i), out);
  return out;
}

/** Lower Cholesky factor in place of a copy. Throws if the matrix is not positive definite. */
export function cholesky(a: Matrix): Matrix {
  const n = a.rows;
  const l = { rows: n, cols: n, data: a.data.slice() };
  for (let i = 0; i < n; i++) {
    const ri = row(l, i);
    for (let j = 0; j <= i; j++) {
      const rj = row(l, j);
      let s = ri[j];
      for (let k = 0; k < j; k++) s -= ri[k] * rj[k];
      if (i === j) {
        if (!(s > 0)) throw new Error(`not positive definite at ${i}: ${s}`);
        ri[i] = Math.sqrt(s);
      } else ri[j] = s / rj[j];
    }
    ri.fill(0, i + 1);
  }
  return l;
}

/** Solves l lᵀ x = b in place. */
export function solveCholesky(l: Matrix, b: Float64Array): Float64Array {
  const n = l.rows;
  for (let i = 0; i < n; i++) {
    const r = row(l, i);
    let s = b[i];
    for (let k = 0; k < i; k++) s -= r[k] * b[k];
    b[i] = s / r[i];
  }
  for (let i = n - 1; i >= 0; i--) {
    b[i] /= l.data[i * n + i];
    const r = row(l, i);
    for (let k = 0; k < i; k++) b[k] -= r[k] * b[i];
  }
  return b;
}

/** Eigenvalues, largest first, and eigenvectors as rows. Householder reduction, then implicit QL. */
export function symmetricEigen(a: Matrix): { values: Float64Array; vectors: Matrix } {
  const n = a.rows;
  const z = a.data.slice();
  const d = new Float64Array(n), e = new Float64Array(n);
  for (let i = n - 1; i > 0; i--) {
    const l = i - 1;
    let h = 0, scale = 0;
    if (l > 0) {
      for (let k = 0; k <= l; k++) scale += Math.abs(z[i * n + k]);
      if (scale === 0) e[i] = z[i * n + l];
      else {
        for (let k = 0; k <= l; k++) {
          z[i * n + k] /= scale;
          h += z[i * n + k] ** 2;
        }
        let f = z[i * n + l];
        const g = f >= 0 ? -Math.sqrt(h) : Math.sqrt(h);
        e[i] = scale * g;
        h -= f * g;
        z[i * n + l] = f - g;
        f = 0;
        for (let j = 0; j <= l; j++) {
          z[j * n + i] = z[i * n + j] / h;
          let s = 0;
          for (let k = 0; k <= j; k++) s += z[j * n + k] * z[i * n + k];
          for (let k = j + 1; k <= l; k++) s += z[k * n + j] * z[i * n + k];
          e[j] = s / h;
          f += e[j] * z[i * n + j];
        }
        const hh = f / (h + h);
        for (let j = 0; j <= l; j++) {
          const fj = z[i * n + j];
          const gj = (e[j] -= hh * fj);
          for (let k = 0; k <= j; k++) z[j * n + k] -= fj * e[k] + gj * z[i * n + k];
        }
      }
    } else e[i] = z[i * n + l];
    d[i] = h;
  }
  for (let i = 0; i < n; i++) {
    if (d[i] !== 0) {
      for (let j = 0; j < i; j++) {
        let g = 0;
        for (let k = 0; k < i; k++) g += z[i * n + k] * z[k * n + j];
        for (let k = 0; k < i; k++) z[k * n + j] -= g * z[k * n + i];
      }
    }
    d[i] = z[i * n + i];
    z[i * n + i] = 1;
    for (let j = 0; j < i; j++) z[j * n + i] = z[i * n + j] = 0;
  }
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  const v = zeros(n, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) v.data[j * n + i] = z[i * n + j];
  let norm = 0;
  for (let i = 0; i < n; i++) norm = Math.max(norm, Math.abs(d[i]) + Math.abs(e[i]));
  for (let l = 0; l < n; l++) {
    for (let turn = 0; ; turn++) {
      let m = l;
      for (; m < n - 1; m++) {
        if (Math.abs(e[m]) <= Number.EPSILON * norm) break;
      }
      if (m === l) break;
      if (turn > 60) throw new Error("no convergence");
      let g = (d[l + 1] - d[l]) / (2 * e[l]);
      let r = Math.hypot(g, 1);
      g = d[m] - d[l] + e[l] / (g + (g >= 0 ? r : -r));
      let s = 1, c = 1, p = 0;
      let i = m - 1;
      for (; i >= l; i--) {
        const f = s * e[i], b = c * e[i];
        r = Math.hypot(f, g);
        e[i + 1] = r;
        if (r === 0) {
          d[i + 1] -= p;
          e[m] = 0;
          break;
        }
        s = f / r;
        c = g / r;
        g = d[i + 1] - p;
        r = (d[i] - g) * s + 2 * c * b;
        p = s * r;
        d[i + 1] = g + p;
        g = c * r - b;
        const hi = row(v, i + 1), lo = row(v, i);
        for (let k = 0; k < n; k++) {
          const t = hi[k];
          hi[k] = s * lo[k] + c * t;
          lo[k] = c * lo[k] - s * t;
        }
      }
      if (r === 0 && i >= l) continue;
      d[l] -= p;
      e[l] = g;
      e[m] = 0;
    }
  }
  const order = [...d.keys()].sort((p, q) => d[q] - d[p]);
  return { values: Float64Array.from(order, (i) => d[i]), vectors: fromRows(order.map((i) => row(v, i))) };
}

/** Complex eigenvalues [re, im] of a general matrix, largest modulus first. Hessenberg reduction, shifted QR. */
export function eigenvalues(a: Matrix): [number, number][] {
  const n = a.rows;
  const h = a.data.slice();
  const at = (i: number, j: number) => i * n + j;
  for (let m = 1; m < n - 1; m++) {
    let x = 0, i = m;
    for (let j = m; j < n; j++) if (Math.abs(h[at(j, m - 1)]) > Math.abs(x)) { x = h[at(j, m - 1)]; i = j; }
    if (i !== m) {
      for (let j = m - 1; j < n; j++) [h[at(i, j)], h[at(m, j)]] = [h[at(m, j)], h[at(i, j)]];
      for (let j = 0; j < n; j++) [h[at(j, i)], h[at(j, m)]] = [h[at(j, m)], h[at(j, i)]];
    }
    if (x === 0) continue;
    for (i = m + 1; i < n; i++) {
      const y = h[at(i, m - 1)] / x;
      if (y === 0) continue;
      h[at(i, m - 1)] = 0;
      for (let j = m; j < n; j++) h[at(i, j)] -= y * h[at(m, j)];
      for (let j = 0; j < n; j++) h[at(j, m)] += y * h[at(j, i)];
    }
  }
  const out: [number, number][] = [];
  let norm = 0;
  for (const value of h) norm = Math.max(norm, Math.abs(value));
  let nn = n - 1, t = 0;
  while (nn >= 0) {
    for (let its = 0; ; its++) {
      let l = nn;
      for (; l >= 1; l--) {
        const s = Math.abs(h[at(l - 1, l - 1)]) + Math.abs(h[at(l, l)]) || norm;
        if (Math.abs(h[at(l, l - 1)]) <= Number.EPSILON * s) { h[at(l, l - 1)] = 0; break; }
      }
      let x = h[at(nn, nn)];
      if (l === nn) { out.push([x + t, 0]); nn--; break; }
      let y = h[at(nn - 1, nn - 1)], w = h[at(nn, nn - 1)] * h[at(nn - 1, nn)];
      if (l === nn - 1) {
        const p = 0.5 * (y - x), q = p * p + w, z = Math.sqrt(Math.abs(q));
        x += t;
        if (q >= 0) {
          const zz = p + (p >= 0 ? z : -z);
          out.push([x + zz, 0], [zz !== 0 ? x - w / zz : x + zz, 0]);
        } else out.push([x + p, z], [x + p, -z]);
        nn -= 2;
        break;
      }
      if (its > 200) throw new Error("no convergence");
      if (its % 10 === 9) {
        t += x;
        for (let i = 0; i <= nn; i++) h[at(i, i)] -= x;
        const s = Math.abs(h[at(nn, nn - 1)]) + Math.abs(h[at(nn - 1, nn - 2)]);
        y = x = 0.75 * s;
        w = -0.4375 * s * s;
      }
      let m = nn - 2, p = 0, q = 0, r = 0;
      for (; m >= l; m--) {
        const z = h[at(m, m)], rr = x - z, ss = y - z;
        p = (rr * ss - w) / h[at(m + 1, m)] + h[at(m, m + 1)];
        q = h[at(m + 1, m + 1)] - z - rr - ss;
        r = h[at(m + 2, m + 1)];
        const s = Math.abs(p) + Math.abs(q) + Math.abs(r);
        p /= s; q /= s; r /= s;
        if (m === l) break;
        const u = Math.abs(h[at(m, m - 1)]) * (Math.abs(q) + Math.abs(r));
        const v = Math.abs(p) * (Math.abs(h[at(m - 1, m - 1)]) + Math.abs(z) + Math.abs(h[at(m + 1, m + 1)]));
        if (u <= Number.EPSILON * v) break;
      }
      for (let i = m + 2; i <= nn; i++) {
        h[at(i, i - 2)] = 0;
        if (i !== m + 2) h[at(i, i - 3)] = 0;
      }
      for (let k = m; k <= nn - 1; k++) {
        if (k !== m) {
          p = h[at(k, k - 1)];
          q = h[at(k + 1, k - 1)];
          r = k !== nn - 1 ? h[at(k + 2, k - 1)] : 0;
          x = Math.abs(p) + Math.abs(q) + Math.abs(r);
          if (x !== 0) { p /= x; q /= x; r /= x; }
        }
        const root = Math.sqrt(p * p + q * q + r * r);
        const s = p >= 0 ? root : -root;
        if (s === 0) continue;
        if (k === m) {
          if (l !== m) h[at(k, k - 1)] = -h[at(k, k - 1)];
        } else h[at(k, k - 1)] = -s * x;
        p += s;
        x = p / s; y = q / s;
        const z = r / s;
        q /= p; r /= p;
        for (let j = k; j <= nn; j++) {
          let pp = h[at(k, j)] + q * h[at(k + 1, j)];
          if (k !== nn - 1) { pp += r * h[at(k + 2, j)]; h[at(k + 2, j)] -= pp * z; }
          h[at(k + 1, j)] -= pp * y;
          h[at(k, j)] -= pp * x;
        }
        const last = Math.min(nn, k + 3);
        for (let i = l; i <= last; i++) {
          let pp = x * h[at(i, k)] + y * h[at(i, k + 1)];
          if (k !== nn - 1) { pp += z * h[at(i, k + 2)]; h[at(i, k + 2)] -= pp * r; }
          h[at(i, k + 1)] -= pp * q;
          h[at(i, k)] -= pp;
        }
      }
    }
  }
  return out.sort((p, q) => Math.hypot(...q) - Math.hypot(...p));
}

/** Leading principal directions of the rows, orthonormal, as rows. */
export function principal(rows: readonly ArrayLike<number>[], most: number): { values: Float64Array; basis: Matrix } {
  const a = fromRows(rows);
  const { values, vectors } = symmetricEigen(gram(a));
  const kept: Float64Array[] = [];
  for (let i = 0; i < Math.min(most, a.rows); i++) {
    if (values[i] < 1e-13 * values[0]) break;
    const b = applyTransposed(a, row(vectors, i).slice());
    for (const other of kept) axpy(-dot(b, other), other, b);
    const s = 1 / Math.sqrt(dot(b, b));
    kept.push(b.map((x) => x * s));
  }
  return { values, basis: fromRows(kept) };
}

/** Least squares with a ridge: finds w (cols a × cols b) that minimises |a w - b|² + ridge |w|². */
export function regress(a: Matrix, b: Matrix, ridge: number): Matrix {
  const at = transpose(a), normal = gram(at);
  for (let i = 0; i < normal.rows; i++) normal.data[i * normal.cols + i] += ridge;
  const l = cholesky(normal);
  const right = transpose(multiply(at, b));
  for (let i = 0; i < right.rows; i++) solveCholesky(l, row(right, i));
  return transpose(right);
}
