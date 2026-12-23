import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";

/** Recomputes the mean deformation gradient of every cell of the body. */
export function updateGradients(pool: Pool, body: Body): void {
  const { x, cells, gradient } = pool;
  const g = 1 / (4 * body.shape.lattice.cellSize);
  const end = body.firstCell + body.cellCount;
  for (let cell = body.firstCell; cell < end; cell++) {
    const c = cell * 8;
    const i0 = cells[c] * 3, i1 = cells[c + 1] * 3, i2 = cells[c + 2] * 3, i3 = cells[c + 3] * 3;
    const i4 = cells[c + 4] * 3, i5 = cells[c + 5] * 3, i6 = cells[c + 6] * 3, i7 = cells[c + 7] * 3;
    for (let k = 0; k < 3; k++) {
      const a = x[i0 + k], b = x[i1 + k], d = x[i2 + k], e = x[i3 + k];
      const p = x[i4 + k], q = x[i5 + k], r = x[i6 + k], s = x[i7 + k];
      const o = cell * 9 + k * 3;
      gradient[o] = (b - a + e - d + q - p + s - r) * g;
      gradient[o + 1] = (d + e - a - b + r + s - p - q) * g;
      gradient[o + 2] = (p + q + r + s - a - b - d - e) * g;
    }
  }
}

/** World positions and normals of the contact points, and the bounds and top speed of the body. */
export function updateContactPoints(pool: Pool, body: Body): void {
  const { x, cells, contactCell, contactWeight, contactRestNormal, contactPoint, contactNormal } = pool;
  const { low, high } = body;
  low.fill(Infinity);
  high.fill(-Infinity);
  const end = body.firstContact + body.contacts.length;
  for (let i = body.firstContact; i < end; i++) {
    const c = contactCell[i] * 8;
    const o = i * 3;
    let px = 0, py = 0, pz = 0;
    for (let k = 0; k < 8; k++) {
      const n = cells[c + k] * 3;
      const b = contactWeight[i * 8 + k];
      px += b * x[n];
      py += b * x[n + 1];
      pz += b * x[n + 2];
    }
    contactPoint[o] = px;
    contactPoint[o + 1] = py;
    contactPoint[o + 2] = pz;
    if (px < low[0]) low[0] = px;
    if (py < low[1]) low[1] = py;
    if (pz < low[2]) low[2] = pz;
    if (px > high[0]) high[0] = px;
    if (py > high[1]) high[1] = py;
    if (pz > high[2]) high[2] = pz;
    transformNormal(pool.gradient, contactCell[i], contactRestNormal, o, contactNormal, o);
  }
}

export function pointInCell(
  x: Float64Array, cells: Uint32Array, cell: number, u: number, v: number, w: number, out: Float32Array | Float64Array, at: number,
): void {
  const c = cell * 8;
  const i0 = cells[c] * 3, i1 = cells[c + 1] * 3, i2 = cells[c + 2] * 3, i3 = cells[c + 3] * 3;
  const i4 = cells[c + 4] * 3, i5 = cells[c + 5] * 3, i6 = cells[c + 6] * 3, i7 = cells[c + 7] * 3;
  const nu = 1 - u, nv = 1 - v, nw = 1 - w;
  const b0 = nu * nv * nw, b1 = u * nv * nw, b2 = nu * v * nw, b3 = u * v * nw;
  const b4 = nu * nv * w, b5 = u * nv * w, b6 = nu * v * w, b7 = u * v * w;
  for (let k = 0; k < 3; k++) {
    out[at + k] =
      b0 * x[i0 + k] + b1 * x[i1 + k] + b2 * x[i2 + k] + b3 * x[i3 + k] +
      b4 * x[i4 + k] + b5 * x[i5 + k] + b6 * x[i6 + k] + b7 * x[i7 + k];
  }
}

/** Normals follow the cofactor of the deformation gradient. */
function transformNormal(
  gradient: Float64Array, cell: number, rest: ArrayLike<number>, from: number, out: Float32Array | Float64Array, to: number,
): void {
  const g = cell * 9;
  const a = gradient[g], b = gradient[g + 1], c = gradient[g + 2];
  const d = gradient[g + 3], e = gradient[g + 4], f = gradient[g + 5];
  const h = gradient[g + 6], i = gradient[g + 7], j = gradient[g + 8];
  const nx = rest[from], ny = rest[from + 1], nz = rest[from + 2];
  const x = (e * j - f * i) * nx + (f * h - d * j) * ny + (d * i - e * h) * nz;
  const y = (c * i - b * j) * nx + (a * j - c * h) * ny + (b * h - a * i) * nz;
  const z = (b * f - c * e) * nx + (c * d - a * f) * ny + (a * e - b * d) * nz;
  const length = Math.sqrt(x * x + y * y + z * z);
  const s = length > 1e-12 ? 1 / length : 0;
  out[to] = x * s;
  out[to + 1] = y * s;
  out[to + 2] = z * s;
}
