import type { BodyShape } from "../../../../src/core/types.ts";
import { Body, inheritedOf, type Inherited } from "./body.ts";
import { dragOf, easeOf } from "./cells.ts";

/** Lightest node and cell, as a share of a full one. Lighter ones would be flung about by any contact. */
const LEAST = 0.02;

const known = new WeakMap<BodyShape, Map<number, BodyShape>>();

/**
 * The same body on cells `factor` times wider, for any body: a whole mould or a piece. The factor must be whole.
 * With a factor of 1 the lattice stays, and the body only learns what `cellTable` needs for a longer step.
 *
 * Fine cells that lie in one wide cube and hang together become one wide cell. If they do not hang together, like
 * the two sides of a cleft, the cube gets a cell for each part. Wide cells share a corner only if their jelly is
 * joined there. Every fine node hands its mass to the corners around it, by the weights with which they move it. Then
 * total mass, centre of mass and the inertia of every motion that the wide lattice can make are those of the fine one.
 */
export function coarsen(fine: BodyShape, factor: number): BodyShape {
  let made = known.get(fine);
  if (!made) known.set(fine, (made = new Map()));
  let shape = made.get(factor);
  if (!shape) made.set(factor, (shape = build(fine, factor)));
  return shape;
}

function build(fine: BodyShape, factor: number): BodyShape {
  const { cellSize: h, nodeRest, cells, fill } = fine.lattice;
  const wide = h * factor, count = fill.length;
  const body = new Body(0, fine);
  if (factor === 1) {
    const shape = { ...fine };
    const nodes = { cell: new Uint32Array(nodeRest.length / 3), weights: new Float64Array((8 * nodeRest.length) / 3) };
    cells.forEach((node, c) => {
      nodes.cell[node] = c >> 3;
      for (let k = 0; k < 8; k++) nodes.weights[8 * node + k] = +(k === (c & 7));
    });
    inheritedOf.set(shape, {
      shape: fine, nodes, nodeMass: body.nodeMass, cellVolume: body.cellVolume, cellDrag: Float64Array.from(fill, dragOf), factor, body,
      fine: { wide: Uint32Array.from(fill, (_, cell) => cell), volume: body.cellVolume, ease: easeOf(body) },
    });
    return shape;
  }
  const at = Int32Array.from(nodeRest, (x) => Math.round(x / h));
  const cubeOf = (cell: number) => [0, 1, 2].map((k) => Math.floor(at[3 * cells[8 * cell] + k] / factor));

  // Fine cells of one cube that share a node belong together.
  const part = new Sets(count);
  const firstAt = new Map<string, number>();
  for (let cell = 0; cell < count; cell++) {
    const cube = cubeOf(cell).join();
    for (let k = 0; k < 8; k++) {
      const key = `${cube}/${cells[8 * cell + k]}`;
      const other = firstAt.get(key);
      if (other === undefined) firstAt.set(key, cell);
      else part.join(other, cell);
    }
  }
  const roots = [...new Set(Array.from({ length: count }, (_, cell) => part.root(cell)))];
  // In the order of the reference: along x, then y, then z.
  const order = roots.map((root) => ({ root, cube: cubeOf(root) })).sort((a, b) => a.cube[2] - b.cube[2] || a.cube[1] - b.cube[1] || a.cube[0] - b.cube[0]);
  const numberOf = new Map(order.map(({ root }, i) => [root, i]));
  const wideOf = Uint32Array.from({ length: count }, (_, cell) => numberOf.get(part.root(cell))!);

  // Two wide cells that share a fine node share all corners that their cubes have in common.
  const corner = new Sets(8 * order.length);
  const around: Set<number>[] = Array.from({ length: nodeRest.length / 3 }, () => new Set());
  for (let c = 0; c < cells.length; c++) around[cells[c]].add(wideOf[c >> 3]);
  for (const near of around) {
    const [first, ...others] = near;
    for (const other of others) {
      const step = order[other].cube.map((x, k) => x - order[first].cube[k]);
      for (let c = 0; c < 8; c++) {
        const there = [c & 1, (c >> 1) & 1, c >> 2].map((o, k) => o - step[k]);
        if (there.every((o) => o === 0 || o === 1)) corner.join(8 * first + c, 8 * other + there[0] + 2 * there[1] + 4 * there[2]);
      }
    }
  }
  const nodeOf = new Map<number, number>();
  const rest: number[] = [];
  const corners = Uint32Array.from({ length: 8 * order.length }, (_, c) => {
    const root = corner.root(c);
    let node = nodeOf.get(root);
    if (node === undefined) {
      nodeOf.set(root, (node = rest.length / 3));
      const { cube } = order[c >> 3];
      rest.push((cube[0] + (c & 1)) * wide, (cube[1] + ((c >> 1) & 1)) * wide, (cube[2] + ((c >> 2) & 1)) * wide);
    }
    return node;
  });

  const place = (cell: number, k: number, x: number) => x / wide - order[cell].cube[k];
  const nodeMass = new Float64Array(rest.length / 3);
  const nodes = { cell: new Uint32Array(around.length), weights: new Float64Array(8 * around.length) };
  around.forEach((near, node) => {
    const [cell] = near;
    if (cell === undefined) return;
    const [u, v, w] = [0, 1, 2].map((k) => (at[3 * node + k] / factor) - order[cell].cube[k]);
    nodes.cell[node] = cell;
    for (let c = 0; c < 8; c++) {
      const share = (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w);
      nodes.weights[8 * node + c] = share;
      nodeMass[corners[8 * cell + c]] += body.nodeMass[node] * share;
    }
  });
  const cellVolume = new Float64Array(order.length), cellDrag = new Float64Array(order.length);
  for (let cell = 0; cell < count; cell++) {
    cellVolume[wideOf[cell]] += body.cellVolume[cell];
    cellDrag[wideOf[cell]] += body.cellVolume[cell] * dragOf(fill[cell]);
  }
  for (let c = 0; c < cellDrag.length; c++) cellDrag[c] /= cellVolume[c];
  const cube = wide ** 3;
  for (let c = 0; c < cellVolume.length; c++) cellVolume[c] = Math.max(cellVolume[c], LEAST * cube);
  for (let i = 0; i < nodeMass.length; i++) nodeMass[i] = Math.max(nodeMass[i], LEAST * cube);

  const { cell: fineCell } = fine.embedding;
  const cell = Uint32Array.from(fineCell, (c) => wideOf[c]);
  const uvw = Float32Array.from(fine.surface.rest, (x, i) => place(cell[Math.floor(i / 3)], i % 3, x));
  const shape: BodyShape = {
    surface: fine.surface, volume: fine.volume, embedding: { cell, uvw },
    lattice: { cellSize: wide, nodeRest: Float32Array.from(rest), cells: corners, fill: Float32Array.from(cellVolume, (v) => Math.min(1, v / cube)) },
  };
  const inherited: Inherited = { shape: fine, nodes, nodeMass, cellVolume, cellDrag, factor, fine: { wide: wideOf, volume: body.cellVolume, ease: easeOf(body) }, body };
  inheritedOf.set(shape, inherited);
  return shape;
}

/** Disjoint sets of numbers. */
class Sets {
  private readonly parent: Int32Array;

  constructor(size: number) {
    this.parent = Int32Array.from({ length: size }, (_, i) => i);
  }

  root(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]];
    return i;
  }

  join(a: number, b: number): void {
    const [x, y] = [this.root(a), this.root(b)];
    this.parent[Math.max(x, y)] = Math.min(x, y);
  }
}
