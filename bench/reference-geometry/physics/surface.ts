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
