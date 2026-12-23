// The stress of the reference, evaluated once for all cells and gathered into nodal forces, instead of being swept.
import type { Pool } from "../../reference/physics/pool.ts";
import type { Stiffness } from "../../reference/physics/material.ts";

const BENDING = 1.5, WARPING = 0.05, UNFOLDING = 150;
export const CREEP_TIME = 0.1;

export interface Cells {
  readonly count: number;
  readonly nodes: Uint32Array;
  readonly volume: Float64Array;
  readonly drag: Float64Array;
  readonly size: number;
}

export const cellsOf = (pool: Pool, size: number): Cells => ({
  count: pool.cellVolume.length, nodes: pool.cells, volume: pool.cellVolume, drag: pool.cellDrag, size,
});

/** Mean gradient (9) and hourglass modes (12) of one cell, per axis: Fu Fv Fw, then uv uw vw uvw. */
export function gather(x: Float64Array, nodes: Uint32Array, c: number, g: number, f: Float64Array, h: Float64Array): void {
  for (let k = 0; k < 3; k++) {
    const a0 = x[3 * nodes[c] + k], a1 = x[3 * nodes[c + 1] + k], a2 = x[3 * nodes[c + 2] + k], a3 = x[3 * nodes[c + 3] + k];
    const a4 = x[3 * nodes[c + 4] + k], a5 = x[3 * nodes[c + 5] + k], a6 = x[3 * nodes[c + 6] + k], a7 = x[3 * nodes[c + 7] + k];
    const s0 = a0 + a1, s1 = a2 + a3, s2 = a4 + a5, s3 = a6 + a7, d0 = a1 - a0, d1 = a3 - a2, d2 = a5 - a4, d3 = a7 - a6;
    f[k] = (d0 + d1 + d2 + d3) * g;
    f[3 + k] = (s1 - s0 + s3 - s2) * g;
    f[6 + k] = (s2 + s3 - s0 - s1) * g;
    h[k] = d1 - d0 + d3 - d2;
    h[3 + k] = d2 + d3 - d0 - d1;
    h[6 + k] = s3 - s2 - s1 + s0;
    h[9 + k] = d3 - d2 - d1 + d0;
  }
}

/** Adds the transpose of `gather`: p is conjugate to F, q to the hourglass modes. */
export function scatter(out: Float64Array, nodes: Uint32Array, c: number, g: number, p: Float64Array, q: Float64Array): void {
  for (let k = 0; k < 3; k++) {
    const pu = p[k] * g, pv = p[3 + k] * g, pw = p[6 + k] * g;
    const uv = q[k], uw = q[3 + k], vw = q[6 + k], uvw = q[9 + k];
    for (let corner = 0; corner < 8; corner++) {
      const u = corner & 1 ? 1 : -1, v = corner & 2 ? 1 : -1, w = corner & 4 ? 1 : -1;
      out[3 * nodes[c + corner] + k] += u * pu + v * pv + w * pw + u * v * uv + u * w * uw + v * w * vw + u * v * w * uvw;
    }
  }
}

const F = new Float64Array(9), G = new Float64Array(9), H = new Float64Array(12), I = new Float64Array(12);
const P = new Float64Array(9), Q = new Float64Array(12), C = new Float64Array(9), E = new Float64Array(6), S = new Float64Array(6);

export function cofactor(f: Float64Array, c: Float64Array): number {
  c[0] = f[4] * f[8] - f[5] * f[7]; c[1] = f[5] * f[6] - f[3] * f[8]; c[2] = f[3] * f[7] - f[4] * f[6];
  c[3] = f[7] * f[2] - f[8] * f[1]; c[4] = f[8] * f[0] - f[6] * f[2]; c[5] = f[6] * f[1] - f[7] * f[0];
  c[6] = f[1] * f[5] - f[2] * f[4]; c[7] = f[2] * f[3] - f[0] * f[5]; c[8] = f[0] * f[4] - f[1] * f[3];
  return f[0] * c[0] + f[1] * c[1] + f[2] * c[2];
}

/** Green strain times two, plus one on the diagonal: uu vv ww uv uw vw. */
function metric(f: Float64Array, s: Float64Array): void {
  s[0] = f[0] * f[0] + f[1] * f[1] + f[2] * f[2];
  s[1] = f[3] * f[3] + f[4] * f[4] + f[5] * f[5];
  s[2] = f[6] * f[6] + f[7] * f[7] + f[8] * f[8];
  s[3] = f[0] * f[3] + f[1] * f[4] + f[2] * f[5];
  s[4] = f[0] * f[6] + f[1] * f[7] + f[2] * f[8];
  s[5] = f[3] * f[6] + f[4] * f[7] + f[5] * f[8];
}

/**
 * Adds to `out` the force of all cells at positions y, where `before` holds the positions `tau` seconds earlier.
 * `bulk` may be zero to leave the volume term to someone else. With `follow` > 0 the creep strain moves by that share.
 */
export function addForces(
  cells: Cells, y: Float64Array, before: Float64Array, creep: Float64Array, k: Stiffness, bulk: number, tau: number,
  follow: number, out: Float64Array,
): void {
  const g = 1 / (4 * cells.size);
  const { shear } = k;
  for (let cell = 0; cell < cells.count; cell++) {
    const c = 8 * cell, m = 6 * cell;
    gather(y, cells.nodes, c, g, F, H);
    gather(before, cells.nodes, c, g, G, I);
    const det = cofactor(F, C);
    metric(F, S);
    metric(G, E);
    const viscous = (2 * k.viscosity + 2 * shear * cells.drag[cell]) / tau;
    const soften = 1 / Math.max(1, (S[0] + S[1] + S[2]) / 3);
    const vis = 0.5 * viscous * soften, lag = 2 * k.slow * soften;
    for (let i = 0; i < 6; i++) {
      const lead = 0.5 * (S[i] - (i < 3 ? 1 : 0)) - creep[m + i];
      creep[m + i] += lead * follow;
      E[i] = (S[i] - E[i]) * vis + lead * lag;
    }
    const pressure = bulk * (det - 1) - shear;
    const v = -cells.volume[cell];
    for (let i = 0; i < 3; i++) {
      P[i] = v * (shear * F[i] + pressure * C[i] + F[i] * E[0] + F[3 + i] * E[3] + F[6 + i] * E[4]);
      P[3 + i] = v * (shear * F[3 + i] + pressure * C[3 + i] + F[i] * E[3] + F[3 + i] * E[1] + F[6 + i] * E[5]);
      P[6 + i] = v * (shear * F[6 + i] + pressure * C[6 + i] + F[i] * E[4] + F[3 + i] * E[5] + F[6 + i] * E[2]);
    }
    let folding = 0;
    for (let i = 0; i < 12; i++) folding += H[i] * H[i];
    const unfold = UNFOLDING * (folding * g * g) ** 2;
    for (let i = 0; i < 12; i++) Q[i] = 4 * g * g * v * ((i < 9 ? BENDING : WARPING) + unfold) * (shear * H[i] + viscous * (H[i] - I[i]));
    scatter(out, cells.nodes, c, g, P, Q);
  }
}

/** Adds the force of a pressure per cell, conjugate to the volume of the cell at positions y. */
export function addPressure(cells: Cells, y: Float64Array, pressure: Float64Array, out: Float64Array): void {
  const g = 1 / (4 * cells.size);
  Q.fill(0);
  for (let cell = 0; cell < cells.count; cell++) {
    gather(y, cells.nodes, 8 * cell, g, F, H);
    cofactor(F, C);
    for (let i = 0; i < 9; i++) P[i] = -cells.volume[cell] * pressure[cell] * C[i];
    scatter(out, cells.nodes, 8 * cell, g, P, Q);
  }
}

/** Relative change of volume of every cell. */
export function dilation(cells: Cells, y: Float64Array, out: Float64Array): void {
  const g = 1 / (4 * cells.size);
  for (let cell = 0; cell < cells.count; cell++) {
    gather(y, cells.nodes, 8 * cell, g, F, H);
    out[cell] = cofactor(F, C) - 1;
  }
}
