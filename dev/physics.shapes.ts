import type { BodyShape, CutPiece, CutResult, WeldPair } from "../src/core/types.ts";

/** Signed distance in rest space, negative inside. */
export type Solid = (x: number, y: number, z: number) => number;

export function roundedBox(width: number, height: number, depth: number, radius: number): Solid {
  return (x, y, z) => {
    const qx = Math.abs(x) - width / 2 + radius, qy = Math.abs(y - height / 2) - height / 2 + radius, qz = Math.abs(z) - depth / 2 + radius;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - radius;
  };
}

export function cylinder(radius: number, height: number, bevel: number): Solid {
  return (x, y, z) => {
    const qr = Math.hypot(x, z) - radius + bevel, qy = Math.abs(y - height / 2) - height / 2 + bevel;
    return Math.hypot(Math.max(qr, 0), Math.max(qy, 0)) + Math.min(Math.max(qr, qy), 0) - bevel;
  };
}

export interface TestJelly {
  readonly solid: Solid;
  readonly shape: BodyShape;
}

interface Grid {
  readonly low: readonly [number, number, number];
  readonly count: readonly [number, number, number];
  readonly cellSize: number;
}

const SURFACE_PER_CELL = 3;

export function buildJelly(solid: Solid, size: readonly [number, number, number], cellSize = 0.18): TestJelly {
  const count = size.map((s) => Math.ceil(s / cellSize - 1e-6)) as [number, number, number];
  const grid: Grid = { low: [(-count[0] * cellSize) / 2, 0, (-count[2] * cellSize) / 2], count, cellSize };
  const cells = new Map<number, number>();
  const corners: number[] = [];
  const nodeRest: number[] = [];
  const nodes = new Map<number, number>();
  const fill: number[] = [];
  for (let k = 0; k < count[2]; k++) for (let j = 0; j < count[1]; j++) for (let i = 0; i < count[0]; i++) {
    const amount = fillOf(solid, grid, i, j, k);
    if (amount === 0) continue;
    cells.set(pack(i, j, k), fill.length);
    fill.push(amount);
    for (let c = 0; c < 8; c++) {
      const a = i + (c & 1), b = j + ((c >> 1) & 1), d = k + ((c >> 2) & 1);
      const key = pack(a, b, d);
      if (!nodes.has(key)) {
        nodes.set(key, nodeRest.length / 3);
        nodeRest.push(grid.low[0] + a * cellSize, grid.low[1] + b * cellSize, grid.low[2] + d * cellSize);
      }
      corners.push(nodes.get(key)!);
    }
  }
  return { solid, shape: assemble(solid, () => 0, grid, cells, nodeRest, corners, fill) };
}

/** Cuts along a rest-space plane, with crossed cells duplicated as the real geometry does. */
export function splitJelly(jelly: TestJelly, normal: readonly [number, number, number], offset: number): { result: CutResult; jellies: TestJelly[] } {
  const { lattice } = jelly.shape;
  const h = lattice.cellSize;
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  lattice.nodeRest.forEach((value, i) => {
    low[i % 3] = Math.min(low[i % 3], value);
    high[i % 3] = Math.max(high[i % 3], value);
  });
  const grid: Grid = { low, count: high.map((v, k) => Math.round((v - low[k]) / h)) as [number, number, number], cellSize: h };
  const plane = (x: number, y: number, z: number) => x * normal[0] + y * normal[1] + z * normal[2] - offset;

  const pieces: CutPiece[] = [];
  const jellies: TestJelly[] = [];
  const copies: Map<number, number>[] = [];
  for (const side of [1, -1] as const) {
    const solid: Solid = (x, y, z) => Math.max(jelly.solid(x, y, z), -side * plane(x, y, z));
    const cells = new Map<number, number>();
    const corners: number[] = [];
    const fill: number[] = [];
    const nodeRest: number[] = [];
    const sourceNode: number[] = [];
    const copy = new Map<number, number>();
    for (let c = 0; c < lattice.fill.length; c++) {
      const first = lattice.cells[c * 8];
      const [i, j, k] = [0, 1, 2].map((a) => Math.round((lattice.nodeRest[first * 3 + a] - low[a]) / h));
      const amount = fillOf(solid, grid, i, j, k);
      if (amount === 0) continue;
      cells.set(pack(i, j, k), fill.length);
      fill.push(amount);
      for (let corner = 0; corner < 8; corner++) {
        const source = lattice.cells[c * 8 + corner];
        if (!copy.has(source)) {
          copy.set(source, sourceNode.length);
          sourceNode.push(source);
          for (let a = 0; a < 3; a++) nodeRest.push(lattice.nodeRest[source * 3 + a]);
        }
        corners.push(copy.get(source)!);
      }
    }
    const shape = assemble(solid, (x, y, z) => (Math.abs(plane(x, y, z)) < 0.02 * h ? 1 : 0), grid, cells, nodeRest, corners, fill);
    copies.push(copy);
    jellies.push({ solid, shape });
    pieces.push({ shape, sourceNode: Uint32Array.from(sourceNode), side });
  }
  const welds: WeldPair[] = [];
  for (const [source, nodeA] of copies[0]) {
    const nodeB = copies[1].get(source);
    if (nodeB !== undefined) welds.push({ pieceA: 0, nodeA, pieceB: 1, nodeB });
  }
  return { result: { pieces, welds }, jellies };
}

function pack(i: number, j: number, k: number): number {
  return ((i + 2) * 512 + j + 2) * 512 + k + 2;
}

function fillOf(solid: Solid, { low, cellSize }: Grid, i: number, j: number, k: number): number {
  const n = 5;
  let inside = 0;
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) {
    if (solid(low[0] + (i + (a + 0.5) / n) * cellSize, low[1] + (j + (b + 0.5) / n) * cellSize, low[2] + (k + (c + 0.5) / n) * cellSize) < 0) inside++;
  }
  return inside / n ** 3;
}

/** Surface nets over a grid finer than the lattice, bound to the given cells. */
function assemble(
  solid: Solid, kindOf: Solid, grid: Grid, cells: Map<number, number>, nodeRest: number[], corners: number[], fill: number[],
): BodyShape {
  const s = grid.cellSize / SURFACE_PER_CELL;
  // The sampling grid is shifted by half a step so that faces on cell boundaries are crossed, not grazed.
  const at = (axis: number, i: number) => grid.low[axis] + (i - 0.5) * s;
  const [nx, ny, nz] = grid.count.map((c) => c * SURFACE_PER_CELL + 2);
  const value = new Float64Array(nx * ny * nz);
  const id = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let k = 0; k < nz; k++) value[id(i, j, k)] = solid(at(0, i), at(1, j), at(2, k));

  const rest: number[] = [];
  const vertexOf = new Map<number, number>();
  for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) for (let k = 0; k < nz - 1; k++) {
    let x = 0, y = 0, z = 0, crossings = 0;
    for (let c = 0; c < 8; c++) for (const bit of [1, 2, 4]) {
      if (c & bit) continue;
      const d = c | bit;
      const a = value[id(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))], b = value[id(i + (d & 1), j + ((d >> 1) & 1), k + (d >> 2))];
      if (a < 0 === b < 0) continue;
      const t = a / (a - b);
      x += (c & 1) + (bit === 1 ? t : 0);
      y += ((c >> 1) & 1) + (bit === 2 ? t : 0);
      z += (c >> 2) + (bit === 4 ? t : 0);
      crossings++;
    }
    if (crossings === 0) continue;
    vertexOf.set(id(i, j, k), rest.length / 3);
    const p = [at(0, i) + (x / crossings) * s, at(1, j) + (y / crossings) * s, at(2, k) + (z / crossings) * s];
    // Averaging the crossings cuts corners; a few projections bring the vertex back onto the solid.
    for (let n = 0; n < 4; n++) {
      const d = solid(p[0], p[1], p[2]);
      const g = gradientOf(solid, p[0], p[1], p[2]);
      for (let a = 0; a < 3; a++) p[a] -= d * g[a];
    }
    rest.push(...p);
  }

  const indices: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (flip) indices.push(a, c, b, a, d, c);
    else indices.push(a, b, c, a, c, d);
  };
  for (let i = 0; i < nx - 1; i++) for (let j = 0; j < ny - 1; j++) for (let k = 0; k < nz - 1; k++) {
    const inside = value[id(i, j, k)] < 0;
    const v = (a: number, b: number, c: number) => vertexOf.get(id(i - a, j - b, k - c))!;
    if (inside !== value[id(i + 1, j, k)] < 0) quad(v(0, 1, 1), v(0, 0, 1), v(0, 0, 0), v(0, 1, 0), !inside);
    if (inside !== value[id(i, j + 1, k)] < 0) quad(v(1, 0, 1), v(1, 0, 0), v(0, 0, 0), v(0, 0, 1), !inside);
    if (inside !== value[id(i, j, k + 1)] < 0) quad(v(1, 1, 0), v(0, 1, 0), v(0, 0, 0), v(1, 0, 0), !inside);
  }

  const vertexCount = rest.length / 3;
  const cell = new Uint32Array(vertexCount);
  const uvw = new Float32Array(3 * vertexCount);
  const restNormal = new Float32Array(3 * vertexCount);
  const kind = new Uint8Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const p = [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]];
    const local = p.map((q, a) => (q - grid.low[a]) / grid.cellSize);
    const home = local.map((q, a) => Math.min(grid.count[a] - 1, Math.max(0, Math.floor(q))));
    let best = Infinity;
    for (let i = home[0] - 1; i <= home[0] + 1; i++) for (let j = home[1] - 1; j <= home[1] + 1; j++) for (let k = home[2] - 1; k <= home[2] + 1; k++) {
      const found = cells.get(pack(i, j, k));
      if (found === undefined) continue;
      const distance = Math.hypot(local[0] - i - 0.5, local[1] - j - 0.5, local[2] - k - 0.5);
      if (distance >= best) continue;
      best = distance;
      cell[v] = found;
      uvw.set([local[0] - i, local[1] - j, local[2] - k], v * 3);
    }
    if (best === Infinity) throw new Error("surface vertex without a cell");
    restNormal.set(gradientOf(solid, p[0], p[1], p[2]), v * 3);
    kind[v] = kindOf(p[0], p[1], p[2]);
  }

  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    volume += (rest[a] * (rest[b + 1] * rest[c + 2] - rest[b + 2] * rest[c + 1])
      + rest[a + 1] * (rest[b + 2] * rest[c] - rest[b] * rest[c + 2])
      + rest[a + 2] * (rest[b] * rest[c + 1] - rest[b + 1] * rest[c])) / 6;
  }
  return {
    surface: { rest: Float32Array.from(rest), restNormal, kind, indices: Uint32Array.from(indices) },
    lattice: { cellSize: grid.cellSize, nodeRest: Float32Array.from(nodeRest), cells: Uint32Array.from(corners), fill: Float32Array.from(fill) },
    embedding: { cell, uvw },
    volume,
  };
}

function gradientOf(solid: Solid, x: number, y: number, z: number): [number, number, number] {
  const e = 1e-4;
  const g = [solid(x + e, y, z) - solid(x - e, y, z), solid(x, y + e, z) - solid(x, y - e, z), solid(x, y, z + e) - solid(x, y, z - e)];
  const length = Math.hypot(...g) || 1;
  return [g[0] / length, g[1] / length, g[2] / length];
}
