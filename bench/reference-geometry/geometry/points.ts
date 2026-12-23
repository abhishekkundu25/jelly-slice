import type { BodyState } from "../../../src/core/types.ts";
import { gridOfLattice, nearestCube } from "./lattice.ts";
import type { CellGrid } from "./lattice.ts";

export interface PointSet {
  count: number;
  rest: Float64Array;
  world: Float64Array;
  cell: Int32Array;
  uvw: Float64Array;
}

export interface Source {
  readonly state: BodyState;
  readonly grid: CellGrid;
  readonly hasCell: (cube: number) => boolean;
}

export function createSource(state: BodyState): Source {
  const grid = gridOfLattice(state.shape.lattice);
  return { state, grid, hasCell: (cube) => grid.cellAt[cube] >= 0 };
}

export function createPoints(capacity: number): PointSet {
  return {
    count: 0,
    rest: new Float64Array(capacity * 3),
    world: new Float64Array(capacity * 3),
    cell: new Int32Array(capacity),
    uvw: new Float64Array(capacity * 3),
  };
}

export function reservePoints(points: PointSet, extra: number): void {
  const needed = points.count + extra;
  if (needed <= points.cell.length) return;
  const larger = createPoints(needed + (needed >> 1));
  larger.rest.set(points.rest);
  larger.world.set(points.world);
  larger.cell.set(points.cell);
  larger.uvw.set(points.uvw);
  points.rest = larger.rest;
  points.world = larger.world;
  points.cell = larger.cell;
  points.uvw = larger.uvw;
}

/**
 * Binds point p to the source cell at a rest position and computes where that is now. Rest is
 * rounded to float32 first, so coincident vertices of a finished mesh compare equal.
 */
export function placePoint(
  source: Source, points: PointSet, p: number, x: number, y: number, z: number, fallbackCell: number,
): void {
  const { lattice } = source.state.shape;
  const p3 = p * 3;
  points.rest[p3] = Math.fround(x);
  points.rest[p3 + 1] = Math.fround(y);
  points.rest[p3 + 2] = Math.fround(z);
  const { cube } = nearestCube(source.grid, x, y, z, source.hasCell);
  const cell = cube < 0 ? fallbackCell : source.grid.cellAt[cube];
  points.cell[p] = cell;
  const node = lattice.cells[cell * 8] * 3;
  for (let k = 0; k < 3; k++) {
    points.uvw[p3 + k] = (points.rest[p3 + k] - lattice.nodeRest[node + k]) / lattice.cellSize;
  }
  updateWorld(source, points, p);
}

export function updateWorld(source: Source, points: PointSet, p: number): void {
  const { cells } = source.state.shape.lattice;
  const { position } = source.state;
  const p3 = p * 3;
  const u = points.uvw[p3];
  const v = points.uvw[p3 + 1];
  const w = points.uvw[p3 + 2];
  const c = points.cell[p] * 8;
  let x = 0, y = 0, z = 0;
  for (let corner = 0; corner < 8; corner++) {
    const weight = (corner & 1 ? u : 1 - u) * (corner & 2 ? v : 1 - v) * (corner & 4 ? w : 1 - w);
    const n = cells[c + corner] * 3;
    x += weight * position[n];
    y += weight * position[n + 1];
    z += weight * position[n + 2];
  }
  points.world[p3] = x;
  points.world[p3 + 1] = y;
  points.world[p3 + 2] = z;
}

export function distanceBetween(coordinates: ArrayLike<number>, a: number, b: number): number {
  const dx = coordinates[a * 3] - coordinates[b * 3];
  const dy = coordinates[a * 3 + 1] - coordinates[b * 3 + 1];
  const dz = coordinates[a * 3 + 2] - coordinates[b * 3 + 2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function createSets(count: number): Int32Array {
  const parent = new Int32Array(count);
  for (let i = 0; i < count; i++) parent[i] = i;
  return parent;
}

export function findSet(parent: Int32Array, i: number): number {
  while (parent[i] !== i) {
    parent[i] = parent[parent[i]];
    i = parent[i];
  }
  return i;
}

export function joinSets(parent: Int32Array, a: number, b: number): void {
  const rootA = findSet(parent, a);
  const rootB = findSet(parent, b);
  if (rootA < rootB) parent[rootB] = rootA;
  else parent[rootA] = rootB;
}
