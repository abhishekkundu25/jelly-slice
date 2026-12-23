// The only stiff part of the jelly is its volume. This filter takes the part of an acceleration that would change the
// volume of cells and shrinks it to what an implicit step may do, with one constant matrix per rest shape:
//   a <- a - (1 - s1/s2) M⁻¹Bᵀ (D⁻¹/s2 + B M⁻¹ Bᵀ)⁻¹ B a,   which equals (M + s1 K)(M + s2 K)⁻¹ in the eigenbasis of
// K = Bᵀ D B, the stiffness of the volume term. B is the change of volume of the cells, D their volume times bulk.
import { type Matrix, cholesky, solveCholesky, zeros } from "./linalg.ts";
import { type Cells, cofactor, gather } from "./force.ts";

export class BulkFilter {
  private readonly factor: Matrix;
  private readonly cells: Cells;
  private readonly invMass: Float64Array;
  private readonly keep: number;
  /** Cofactors at the positions used for B. */
  readonly cof: Float64Array;
  private readonly change: Float64Array;
  private readonly g: number;

  constructor(cells: Cells, rest: Float64Array, invMass: Float64Array, bulk: number, s1: number, s2: number) {
    this.cells = cells;
    this.invMass = invMass;
    this.keep = 1 - s1 / s2;
    this.g = 1 / (4 * cells.size);
    this.cof = new Float64Array(9 * cells.count);
    this.change = new Float64Array(cells.count);
    this.moveTo(rest);
    const n = cells.count;
    const schur = zeros(n, n);
    const around: number[][] = Array.from({ length: invMass.length }, () => []);
    cells.nodes.forEach((node, i) => around[node].push(i));
    const p = new Float64Array(3), q = new Float64Array(3);
    around.forEach((corners, node) => {
      for (const i of corners) {
        this.slope(i, p);
        for (const j of corners) {
          this.slope(j, q);
          schur.data[(i >> 3) * n + (j >> 3)] += (p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) * invMass[node];
        }
      }
    });
    for (let i = 0; i < n; i++) schur.data[i * n + i] += 1 / (s2 * bulk * cells.volume[i]);
    this.factor = cholesky(schur);
  }

  /** Change of the relative volume of a cell with the position of one of its corners. */
  private slope(corner: number, out: Float64Array): void {
    const c = 9 * (corner >> 3), k = corner & 7, { cof, g } = this;
    const u = k & 1 ? g : -g, v = k & 2 ? g : -g, w = k & 4 ? g : -g;
    for (let i = 0; i < 3; i++) out[i] = u * cof[c + i] + v * cof[c + 3 + i] + w * cof[c + 6 + i];
  }

  /** Takes B from these positions. The factorised matrix stays that of the rest shape. */
  moveTo(x: Float64Array): void {
    const f = new Float64Array(9), h = new Float64Array(12), c = new Float64Array(9);
    for (let cell = 0; cell < this.cells.count; cell++) {
      gather(x, this.cells.nodes, 8 * cell, this.g, f, h);
      cofactor(f, c);
      this.cof.set(c, 9 * cell);
    }
  }

  apply(a: Float64Array): void {
    const { change, cells, invMass } = this;
    const s = new Float64Array(3);
    for (let i = 0; i < cells.nodes.length; i++) {
      if ((i & 7) === 0) change[i >> 3] = 0;
      this.slope(i, s);
      const o = 3 * cells.nodes[i];
      change[i >> 3] += s[0] * a[o] + s[1] * a[o + 1] + s[2] * a[o + 2];
    }
    solveCholesky(this.factor, change);
    for (let i = 0; i < cells.nodes.length; i++) {
      this.slope(i, s);
      const o = 3 * cells.nodes[i], p = this.keep * change[i >> 3] * invMass[cells.nodes[i]];
      a[o] -= p * s[0];
      a[o + 1] -= p * s[1];
      a[o + 2] -= p * s[2];
    }
  }
}

