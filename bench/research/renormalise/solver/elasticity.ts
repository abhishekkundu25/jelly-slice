import type { Pool } from "../../../reference/physics/pool.ts";
import { CELL_WORDS } from "./cells.ts";
import type { Law } from "./couplings.ts";

/** How much stiffer the hourglass modes get in a cell that is folding over itself. */
const UNFOLDING = 150;

/**
 * One Gauss-Seidel sweep over cells [start, end).
 *
 * The eight corners are transformed to seven modes per axis: the three columns of the mean
 * deformation gradient F and four hourglass modes, which vanish for any affine motion and carry
 * the bending stiffness. F follows a stable neo-Hookean law written so that every term is zero at
 * rest, P = shear (F - cof F) + bulk (det F - 1) cof F + 2 F (viscosity dE/dt + slow (E - C)), and
 * each cell takes one linearised implicit step. Both loss terms use the Green strain E, so rigid
 * motion is never damped. C is a creep strain that follows E with a delay: viscosity alone would
 * kill the fast ripples long before the slow sway, while this branch takes the same share per
 * second from both.
 */
export function solveCells(
  pool: Pool,
  /** The numbers of each cell from `cellTable`. */
  own: Float64Array,
  start: number,
  end: number,
  cellSize: number,
  law: Law,
  dt: number,
): void {
  const { x, prev, invMass, cells, cellVolume, creep } = pool;
  const { shear, bulk, warping: WARPING, hourglassViscosity } = law;
  const delayed = 2 * law.slow;
  const follow = dt / law.creepTime;
  const evenViscous = (2 * law.viscosity) / dt;
  const evenBending = (2 * hourglassViscosity) / dt;
  const dragged = (2 * shear) / dt;
  const { softeningViscosity, softeningStep } = law;
  const softViscous = (2 * softeningViscosity) / softeningStep, softDragged = (2 * shear) / softeningStep;
  const g = 1 / (4 * cellSize);

  for (let cell = start; cell < end; cell++) {
    const c = cell * 8;
    const n0 = cells[c], n1 = cells[c + 1], n2 = cells[c + 2], n3 = cells[c + 3];
    const n4 = cells[c + 4], n5 = cells[c + 5], n6 = cells[c + 6], n7 = cells[c + 7];
    const i0 = n0 * 3, i1 = n1 * 3, i2 = n2 * 3, i3 = n3 * 3;
    const i4 = n4 * 3, i5 = n5 * 3, i6 = n6 * 3, i7 = n7 * 3;
    const w0 = invMass[n0], w1 = invMass[n1], w2 = invMass[n2], w3 = invMass[n3];
    const w4 = invMass[n4], w5 = invMass[n5], w6 = invMass[n6], w7 = invMass[n7];

    const at = (cell - start) * CELL_WORDS;

    let a = x[i0], b = x[i1], s0 = a + b, d0 = b - a;
    a = x[i2]; b = x[i3];
    let s1 = a + b, d1 = b - a;
    a = x[i4]; b = x[i5];
    let s2 = a + b, d2 = b - a;
    a = x[i6]; b = x[i7];
    let s3 = a + b, d3 = b - a;
    const Huvx = d1 - d0 + d3 - d2, Huwx = d2 + d3 - d0 - d1, Hvwx = s3 - s2 - s1 + s0, Hwpx = d3 - d2 - d1 + d0;
    const Fux = (d0 + d1 + d2 + d3) * g, Fvx = (s1 - s0 + s3 - s2) * g;
    const Fwx = (s2 + s3 - s0 - s1) * g;

    a = x[i0 + 1]; b = x[i1 + 1]; s0 = a + b; d0 = b - a;
    a = x[i2 + 1]; b = x[i3 + 1]; s1 = a + b; d1 = b - a;
    a = x[i4 + 1]; b = x[i5 + 1]; s2 = a + b; d2 = b - a;
    a = x[i6 + 1]; b = x[i7 + 1]; s3 = a + b; d3 = b - a;
    const Huvy = d1 - d0 + d3 - d2, Huwy = d2 + d3 - d0 - d1, Hvwy = s3 - s2 - s1 + s0, Hwpy = d3 - d2 - d1 + d0;
    const Fuy = (d0 + d1 + d2 + d3) * g, Fvy = (s1 - s0 + s3 - s2) * g;
    const Fwy = (s2 + s3 - s0 - s1) * g;

    a = x[i0 + 2]; b = x[i1 + 2]; s0 = a + b; d0 = b - a;
    a = x[i2 + 2]; b = x[i3 + 2]; s1 = a + b; d1 = b - a;
    a = x[i4 + 2]; b = x[i5 + 2]; s2 = a + b; d2 = b - a;
    a = x[i6 + 2]; b = x[i7 + 2]; s3 = a + b; d3 = b - a;
    const Huvz = d1 - d0 + d3 - d2, Huwz = d2 + d3 - d0 - d1, Hvwz = s3 - s2 - s1 + s0, Hwpz = d3 - d2 - d1 + d0;
    const Fuz = (d0 + d1 + d2 + d3) * g, Fvz = (s1 - s0 + s3 - s2) * g;
    const Fwz = (s2 + s3 - s0 - s1) * g;

    a = prev[i0]; b = prev[i1]; s0 = a + b; d0 = b - a;
    a = prev[i2]; b = prev[i3]; s1 = a + b; d1 = b - a;
    a = prev[i4]; b = prev[i5]; s2 = a + b; d2 = b - a;
    a = prev[i6]; b = prev[i7]; s3 = a + b; d3 = b - a;
    const Iuvx = d1 - d0 + d3 - d2, Iuwx = d2 + d3 - d0 - d1, Ivwx = s3 - s2 - s1 + s0, Iwpx = d3 - d2 - d1 + d0;
    const Gux = (d0 + d1 + d2 + d3) * g, Gvx = (s1 - s0 + s3 - s2) * g;
    const Gwx = (s2 + s3 - s0 - s1) * g;

    a = prev[i0 + 1]; b = prev[i1 + 1]; s0 = a + b; d0 = b - a;
    a = prev[i2 + 1]; b = prev[i3 + 1]; s1 = a + b; d1 = b - a;
    a = prev[i4 + 1]; b = prev[i5 + 1]; s2 = a + b; d2 = b - a;
    a = prev[i6 + 1]; b = prev[i7 + 1]; s3 = a + b; d3 = b - a;
    const Iuvy = d1 - d0 + d3 - d2, Iuwy = d2 + d3 - d0 - d1, Ivwy = s3 - s2 - s1 + s0, Iwpy = d3 - d2 - d1 + d0;
    const Guy = (d0 + d1 + d2 + d3) * g, Gvy = (s1 - s0 + s3 - s2) * g;
    const Gwy = (s2 + s3 - s0 - s1) * g;

    a = prev[i0 + 2]; b = prev[i1 + 2]; s0 = a + b; d0 = b - a;
    a = prev[i2 + 2]; b = prev[i3 + 2]; s1 = a + b; d1 = b - a;
    a = prev[i4 + 2]; b = prev[i5 + 2]; s2 = a + b; d2 = b - a;
    a = prev[i6 + 2]; b = prev[i7 + 2]; s3 = a + b; d3 = b - a;
    const Iuvz = d1 - d0 + d3 - d2, Iuwz = d2 + d3 - d0 - d1, Ivwz = s3 - s2 - s1 + s0, Iwpz = d3 - d2 - d1 + d0;
    const Guz = (d0 + d1 + d2 + d3) * g, Gvz = (s1 - s0 + s3 - s2) * g;
    const Gwz = (s2 + s3 - s0 - s1) * g;

    const Cux = Fvy * Fwz - Fvz * Fwy, Cuy = Fvz * Fwx - Fvx * Fwz, Cuz = Fvx * Fwy - Fvy * Fwx;
    const Cvx = Fwy * Fuz - Fwz * Fuy, Cvy = Fwz * Fux - Fwx * Fuz, Cvz = Fwx * Fuy - Fwy * Fux;
    const Cwx = Fuy * Fvz - Fuz * Fvy, Cwy = Fuz * Fvx - Fux * Fvz, Cwz = Fux * Fvy - Fuy * Fvx;
    const det = Fux * Cux + Fuy * Cuy + Fuz * Cuz;
    const cofNorm = Cux * Cux + Cuy * Cuy + Cuz * Cuz + Cvx * Cvx + Cvy * Cvy + Cvz * Cvz + Cwx * Cwx + Cwy * Cwy + Cwz * Cwz;

    const suu = Fux * Fux + Fuy * Fuy + Fuz * Fuz, svv = Fvx * Fvx + Fvy * Fvy + Fvz * Fvz;
    const sww = Fwx * Fwx + Fwy * Fwy + Fwz * Fwz;
    // Dividing by the squared stretch keeps the frozen linearisation stable at large strain.
    const viscous = evenViscous + dragged * own[at + 2], stiff = evenBending + dragged * own[at + 2];
    const soften = 1 / Math.max(1, (suu + svv + sww) / 3);
    const vis = 0.5 * viscous * soften;
    const lag = delayed * soften;
    const suv = Fux * Fvx + Fuy * Fvy + Fuz * Fvz, suw = Fux * Fwx + Fuy * Fwy + Fuz * Fwz, svw = Fvx * Fwx + Fvy * Fwy + Fvz * Fwz;
    const m = cell * 6;
    const Luu = 0.5 * (suu - 1) - creep[m], Lvv = 0.5 * (svv - 1) - creep[m + 1], Lww = 0.5 * (sww - 1) - creep[m + 2];
    const Luv = 0.5 * suv - creep[m + 3], Luw = 0.5 * suw - creep[m + 4], Lvw = 0.5 * svw - creep[m + 5];
    creep[m] += Luu * follow;
    creep[m + 1] += Lvv * follow;
    creep[m + 2] += Lww * follow;
    creep[m + 3] += Luv * follow;
    creep[m + 4] += Luw * follow;
    creep[m + 5] += Lvw * follow;
    const Euu = (suu - Gux * Gux - Guy * Guy - Guz * Guz) * vis + Luu * lag;
    const Evv = (svv - Gvx * Gvx - Gvy * Gvy - Gvz * Gvz) * vis + Lvv * lag;
    const Eww = (sww - Gwx * Gwx - Gwy * Gwy - Gwz * Gwz) * vis + Lww * lag;
    const Euv = (suv - Gux * Gvx - Guy * Gvy - Guz * Gvz) * vis + Luv * lag;
    const Euw = (suw - Gux * Gwx - Guy * Gwy - Guz * Gwz) * vis + Luw * lag;
    const Evw = (svw - Gvx * Gwx - Gvy * Gwy - Gvz * Gwz) * vis + Lvw * lag;

    const wSum = w0 + w1 + w2 + w3 + w4 + w5 + w6 + w7;
    const wMax = Math.max(w0, w1, w2, w3, w4, w5, w6, w7);
    // Uneven node masses couple the modes; this bound keeps the simultaneous mode update stable.
    const w = Math.max(wSum, 4.5 * wMax);
    const load = dt * dt * cellVolume[cell] * law.stiffening;
    const beta = load * w * g * g;
    const softBeta = beta * own[at + 1], softStiff = softViscous + softDragged * own[at + 2];
    const den = 1 + softBeta * (2 * shear + softStiff + delayed);

    const pressure = bulk * (det - 1) - shear;
    let Pux = shear * Fux + pressure * Cux + Fux * Euu + Fvx * Euv + Fwx * Euw;
    let Puy = shear * Fuy + pressure * Cuy + Fuy * Euu + Fvy * Euv + Fwy * Euw;
    let Puz = shear * Fuz + pressure * Cuz + Fuz * Euu + Fvz * Euv + Fwz * Euw;
    let Pvx = shear * Fvx + pressure * Cvx + Fux * Euv + Fvx * Evv + Fwx * Evw;
    let Pvy = shear * Fvy + pressure * Cvy + Fuy * Euv + Fvy * Evv + Fwy * Evw;
    let Pvz = shear * Fvz + pressure * Cvz + Fuz * Euv + Fvz * Evv + Fwz * Evw;
    let Pwx = shear * Fwx + pressure * Cwx + Fux * Euw + Fvx * Evw + Fwx * Eww;
    let Pwy = shear * Fwy + pressure * Cwy + Fuy * Euw + Fvy * Evw + Fwy * Eww;
    let Pwz = shear * Fwz + pressure * Cwz + Fuz * Euw + Fvz * Evw + Fwz * Eww;

    const along = Pux * Cux + Puy * Cuy + Puz * Cuz + Pvx * Cvx + Pvy * Cvy + Pvz * Cvz + Pwx * Cwx + Pwy * Cwy + Pwz * Cwz;
    const relief = (softBeta * bulk * along) / (den + softBeta * bulk * cofNorm);
    const k = (-load * g) / den;
    Pux = (Pux - relief * Cux) * k; Puy = (Puy - relief * Cuy) * k; Puz = (Puz - relief * Cuz) * k;
    Pvx = (Pvx - relief * Cvx) * k; Pvy = (Pvy - relief * Cvy) * k; Pvz = (Pvz - relief * Cvz) * k;
    Pwx = (Pwx - relief * Cwx) * k; Pwy = (Pwy - relief * Cwy) * k; Pwz = (Pwz - relief * Cwz) * k;

    const q = 4 * g * g * load;
    const folding = (Huvx * Huvx + Huvy * Huvy + Huvz * Huvz + Huwx * Huwx + Huwy * Huwy + Huwz * Huwz
      + Hvwx * Hvwx + Hvwy * Hvwy + Hvwz * Hvwz + Hwpx * Hwpx + Hwpy * Hwpy + Hwpz * Hwpz) * g * g;
    // Without this a crumpled scrap has a second resting shape, with inverted corners and a sound mean gradient.
    const unfold = UNFOLDING * folding * folding;
    const warping = WARPING + unfold;
    const bending = own[at] + unfold;
    const bend = (-q * bending) / (1 + q * w * bending * (shear + softStiff));
    const warp = (-q * warping) / (1 + q * w * warping * (shear + softStiff));

    {
      const uv = bend * (shear * Huvx + stiff * (Huvx - Iuvx));
      const uw = bend * (shear * Huwx + stiff * (Huwx - Iuwx));
      const vw = bend * (shear * Hvwx + stiff * (Hvwx - Ivwx));
      const wp = warp * (shear * Hwpx + stiff * (Hwpx - Iwpx));
      const lu = Pux - uw, lv = Pvx - vw, lc = uv - wp, hu = Pux + uw, hv = Pvx + vw, hc = uv + wp;
      x[i0] += w0 * (lc - lu - lv - Pwx);
      x[i1] += w1 * (lu - lv - lc - Pwx);
      x[i2] += w2 * (lv - lu - lc - Pwx);
      x[i3] += w3 * (lu + lv + lc - Pwx);
      x[i4] += w4 * (hc - hu - hv + Pwx);
      x[i5] += w5 * (hu - hv - hc + Pwx);
      x[i6] += w6 * (hv - hu - hc + Pwx);
      x[i7] += w7 * (hu + hv + hc + Pwx);
    }
    {
      const uv = bend * (shear * Huvy + stiff * (Huvy - Iuvy));
      const uw = bend * (shear * Huwy + stiff * (Huwy - Iuwy));
      const vw = bend * (shear * Hvwy + stiff * (Hvwy - Ivwy));
      const wp = warp * (shear * Hwpy + stiff * (Hwpy - Iwpy));
      const lu = Puy - uw, lv = Pvy - vw, lc = uv - wp, hu = Puy + uw, hv = Pvy + vw, hc = uv + wp;
      x[i0 + 1] += w0 * (lc - lu - lv - Pwy);
      x[i1 + 1] += w1 * (lu - lv - lc - Pwy);
      x[i2 + 1] += w2 * (lv - lu - lc - Pwy);
      x[i3 + 1] += w3 * (lu + lv + lc - Pwy);
      x[i4 + 1] += w4 * (hc - hu - hv + Pwy);
      x[i5 + 1] += w5 * (hu - hv - hc + Pwy);
      x[i6 + 1] += w6 * (hv - hu - hc + Pwy);
      x[i7 + 1] += w7 * (hu + hv + hc + Pwy);
    }
    {
      const uv = bend * (shear * Huvz + stiff * (Huvz - Iuvz));
      const uw = bend * (shear * Huwz + stiff * (Huwz - Iuwz));
      const vw = bend * (shear * Hvwz + stiff * (Hvwz - Ivwz));
      const wp = warp * (shear * Hwpz + stiff * (Hwpz - Iwpz));
      const lu = Puz - uw, lv = Pvz - vw, lc = uv - wp, hu = Puz + uw, hv = Pvz + vw, hc = uv + wp;
      x[i0 + 2] += w0 * (lc - lu - lv - Pwz);
      x[i1 + 2] += w1 * (lu - lv - lc - Pwz);
      x[i2 + 2] += w2 * (lv - lu - lc - Pwz);
      x[i3 + 2] += w3 * (lu + lv + lc - Pwz);
      x[i4 + 2] += w4 * (hc - hu - hv + Pwz);
      x[i5 + 2] += w5 * (hu - hv - hc + Pwz);
      x[i6 + 2] += w6 * (hv - hu - hc + Pwz);
      x[i7 + 2] += w7 * (hu + hv + hc + Pwz);
    }
  }
}

/** Lets the creep strain of the cells catch up at once, using the current gradients. */
export function relax({ gradient: f, creep }: Pool, start: number, end: number): void {
  for (let cell = start; cell < end; cell++) {
    const g = cell * 9;
    const dot = (a: number, b: number) => f[g + a] * f[g + b] + f[g + 3 + a] * f[g + 3 + b] + f[g + 6 + a] * f[g + 6 + b];
    creep.set([(dot(0, 0) - 1) / 2, (dot(1, 1) - 1) / 2, (dot(2, 2) - 1) / 2, dot(0, 1) / 2, dot(0, 2) / 2, dot(1, 2) / 2], cell * 6);
  }
}
