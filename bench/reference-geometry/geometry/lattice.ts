import type { Lattice } from "../../../src/core/types.ts";

/** Integer addressing of a lattice. Within one body every rest cube holds at most one cell. */
export interface CellGrid {
  readonly origin: readonly [number, number, number];
  readonly cellSize: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Cube index to cell index, or -1. */
  readonly cellAt: Int32Array;
}

/** Cells with less jelly than this are dropped unless a surface vertex needs them. */
export const MIN_FILL = 1e-4;

export function gridOfLattice(lattice: Lattice): CellGrid {
  const { nodeRest, cells, cellSize } = lattice;
  const low: [number, number, number] = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nodeRest.length; i++) {
    const k = i % 3;
    if (nodeRest[i] < low[k]) low[k] = nodeRest[i];
    if (nodeRest[i] > high[k]) high[k] = nodeRest[i];
  }
  const nx = Math.round((high[0] - low[0]) / cellSize);
  const ny = Math.round((high[1] - low[1]) / cellSize);
  const nz = Math.round((high[2] - low[2]) / cellSize);
  const cellAt = new Int32Array(nx * ny * nz).fill(-1);
  for (let c = 0; c * 8 < cells.length; c++) {
    const node = cells[c * 8] * 3;
    const i = Math.round((nodeRest[node] - low[0]) / cellSize);
    const j = Math.round((nodeRest[node + 1] - low[1]) / cellSize);
    const k = Math.round((nodeRest[node + 2] - low[2]) / cellSize);
    cellAt[i + nx * (j + ny * k)] = c;
  }
  return { origin: low, cellSize, nx, ny, nz, cellAt };
}

const nearest = { cube: -1, excess: 0 };

/**
 * The accepted cube that contains the point, or else the closest accepted one around it.
 * `excess` is how far outside that cube the point lies, in cells. The result object is reused.
 */
export function nearestCube(
  grid: CellGrid, x: number, y: number, z: number, accepts: (cube: number) => boolean,
): { readonly cube: number; readonly excess: number } {
  const gx = (x - grid.origin[0]) / grid.cellSize;
  const gy = (y - grid.origin[1]) / grid.cellSize;
  const gz = (z - grid.origin[2]) / grid.cellSize;
  const i0 = Math.floor(gx);
  const j0 = Math.floor(gy);
  const k0 = Math.floor(gz);
  nearest.cube = -1;
  nearest.excess = Infinity;
  for (let ring = 0; ring < 2 && nearest.cube < 0; ring++) {
    for (let k = k0 - ring; k <= k0 + ring; k++) {
      if (k < 0 || k >= grid.nz) continue;
      for (let j = j0 - ring; j <= j0 + ring; j++) {
        if (j < 0 || j >= grid.ny) continue;
        for (let i = i0 - ring; i <= i0 + ring; i++) {
          if (i < 0 || i >= grid.nx) continue;
          const cube = i + grid.nx * (j + grid.ny * k);
          if (!accepts(cube)) continue;
          const excess = Math.max(i - gx, gx - i - 1, j - gy, gy - j - 1, k - gz, gz - k - 1, 0);
          if (excess < nearest.excess) {
            nearest.cube = cube;
            nearest.excess = excess;
          }
        }
      }
    }
  }
  return nearest;
}

const AXES = [0, 2, 1] as const;
const pending = [new Float64Array(64), new Float64Array(64), new Float64Array(64)];
const lower = [new Float64Array(64), new Float64Array(64), new Float64Array(64)];
const upper = new Float64Array(64);

/**
 * Exact jelly volume in every cube, as a fraction of the cube. Triangles are clipped to cubes; each
 * part adds the volume below it inside its own cube, and its full column to all cubes underneath.
 */
export function cubeVolumes(
  points: ArrayLike<number>, indices: ArrayLike<number>, indexCount: number, grid: CellGrid,
): Float64Array {
  const { nx, ny, nz, origin, cellSize } = grid;
  const volume = new Float64Array(nx * ny * nz);
  const area = new Float64Array(nx * ny * nz);
  const scale = 1 / cellSize;

  const addPart = (polygon: Float64Array, count: number): void => {
    let mx = 0, my = 0, mz = 0;
    for (let i = 0; i < count; i++) {
      mx += polygon[i * 3];
      my += polygon[i * 3 + 1];
      mz += polygon[i * 3 + 2];
    }
    const i = Math.min(nx - 1, Math.max(0, Math.floor(mx / count)));
    const j = Math.min(ny - 1, Math.max(0, Math.floor(my / count)));
    const k = Math.min(nz - 1, Math.max(0, Math.floor(mz / count)));
    const cube = i + nx * (j + ny * k);
    for (let t = 1; t + 1 < count; t++) {
      const b = t * 3;
      const c = b + 3;
      const up =
        0.5 *
        ((polygon[b + 2] - polygon[2]) * (polygon[c] - polygon[0]) -
          (polygon[b] - polygon[0]) * (polygon[c + 2] - polygon[2]));
      area[cube] += up;
      volume[cube] += up * ((polygon[1] + polygon[b + 1] + polygon[c + 1]) / 3 - j);
    }
  };

  const splitAlong = (level: number, polygon: Float64Array, count: number): void => {
    if (level === 3) {
      addPart(polygon, count);
      return;
    }
    const axis = AXES[level];
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < count; i++) {
      const value = polygon[i * 3 + axis];
      if (value < low) low = value;
      if (value > high) high = value;
    }
    const first = Math.floor(low) + 1;
    if (first >= high) {
      splitAlong(level + 1, polygon, count);
      return;
    }
    const rest = pending[level];
    const below = lower[level];
    for (let i = 0; i < count * 3; i++) rest[i] = polygon[i];
    let restCount = count;
    for (let plane = first; plane < high; plane++) {
      let belowCount = 0;
      let upperCount = 0;
      for (let i = 0; i < restCount; i++) {
        const a = i * 3;
        const b = (i + 1 === restCount ? 0 : i + 1) * 3;
        const da = rest[a + axis] - plane;
        const db = rest[b + axis] - plane;
        if (da <= 0) {
          for (let k = 0; k < 3; k++) below[belowCount * 3 + k] = rest[a + k];
          belowCount++;
        }
        if (da >= 0) {
          for (let k = 0; k < 3; k++) upper[upperCount * 3 + k] = rest[a + k];
          upperCount++;
        }
        if (da * db < 0) {
          const t = da / (da - db);
          for (let k = 0; k < 3; k++) {
            const value = k === axis ? plane : rest[a + k] + t * (rest[b + k] - rest[a + k]);
            below[belowCount * 3 + k] = value;
            upper[upperCount * 3 + k] = value;
          }
          belowCount++;
          upperCount++;
        }
      }
      for (let i = 0; i < upperCount * 3; i++) rest[i] = upper[i];
      restCount = upperCount;
      if (belowCount > 2) splitAlong(level + 1, below, belowCount);
    }
    if (restCount > 2) splitAlong(level + 1, rest, restCount);
  };

  const triangle = new Float64Array(9);
  for (let i = 0; i < indexCount; i += 3) {
    for (let corner = 0; corner < 3; corner++) {
      const p = indices[i + corner] * 3;
      for (let k = 0; k < 3; k++) triangle[corner * 3 + k] = (points[p + k] - origin[k]) * scale;
    }
    splitAlong(0, triangle, 3);
  }

  for (let k = 0; k < nz; k++) {
    for (let i = 0; i < nx; i++) {
      let column = 0;
      for (let j = ny - 1; j >= 0; j--) {
        const cube = i + nx * (j + ny * k);
        volume[cube] += column;
        column += area[cube];
      }
    }
  }
  return volume;
}
