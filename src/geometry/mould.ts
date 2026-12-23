import { SurfaceKind } from "../core/types.ts";
import type { BodyShape, MouldId } from "../core/types.ts";
import { CORES, coreField } from "./core.ts";
import { surfaceVolume } from "./deform.ts";
import { MOULD_FIELDS } from "./fields.ts";
import { cubeVolumes, MIN_FILL, nearestCube } from "./lattice.ts";
import type { CellGrid } from "./lattice.ts";
import { polygonise } from "./polygonise.ts";
import type { Field } from "./polygonise.ts";

/** Typical edge length of surface triangles, in rest units. */
export const SURFACE_SPACING = 0.032;
const DEFAULT_CELL_SIZE = 0.17;

const cache = new Map<string, BodyShape>();

export function createMould(id: MouldId, cellSize = DEFAULT_CELL_SIZE, spacing = SURFACE_SPACING): BodyShape {
  const key = `${id}/${cellSize}/${spacing}`;
  const known = cache.get(key);
  if (known) return known;
  const { field, low, high } = MOULD_FIELDS[id];
  // The box has just enough room around the mould for the usual triangles.
  const room = 2 * (spacing - SURFACE_SPACING);
  const mesh = polygonise(field, low.map((a) => a - room), high.map((a) => a + room), spacing);
  const shape = embed(Float32Array.from(mesh.points), Float32Array.from(mesh.normals), mesh.indices, cellSize, spacing);
  cache.set(key, shape);
  return shape;
}

/** Points along each edge of a cell by which the liquid in it is measured. */
const SPLIT = 5;

/**
 * The mould with a pocket full of liquid. Its surface is that of the solid one, because the renderer finds the pocket by
 * itself. The liquid moves with the lattice, which hardly resists there.
 */
export function createFilled(id: MouldId, cell = DEFAULT_CELL_SIZE, spacing = SURFACE_SPACING): BodyShape {
  const key = `${id}/${cell}/${spacing}/filled`;
  const known = cache.get(key);
  if (known) return known;
  const solid = createMould(id, cell, spacing), { nodeRest, cells, cellSize, fill } = solid.lattice, core = coreField(CORES[id]);
  const liquid = fill.map((share, cell) => {
    const n = 3 * cells[8 * cell]!, at = (k: number, i: number) => nodeRest[n + k]! + ((i + 0.5) * cellSize) / SPLIT;
    let wet = 0;
    for (let i = 0; i < SPLIT; i++)
      for (let j = 0; j < SPLIT; j++) for (let k = 0; k < SPLIT; k++) if (core(at(0, i), at(1, j), at(2, k)) < 0) wet++;
    return Math.min(1, wet / SPLIT ** 3 / share);
  });
  const shape: BodyShape = { ...solid, lattice: { ...solid.lattice, liquid } };
  cache.set(key, shape);
  return shape;
}

/** Takes over a mould that another thread has made. */
export function rememberMould(id: MouldId, shape: BodyShape, cell = DEFAULT_CELL_SIZE, spacing = SURFACE_SPACING): void {
  const key = `${id}/${cell}/${spacing}`;
  if (!cache.has(key)) cache.set(key, shape);
}

/** A small rounded cube of the given width, with a lattice so coarse that dozens of them are cheap. */
export function createNugget(width: number): BodyShape {
  const key = `nugget/${width}`;
  const known = cache.get(key);
  if (known) return known;
  const half = width / 2;
  const round = 0.3 * half;
  const field: Field = (x, y, z) => {
    const qx = Math.abs(x) - half + round, qy = Math.abs(y - half) - half + round, qz = Math.abs(z) - half + round;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - round;
  };
  const edge = half + 0.05;
  const mesh = polygonise(field, [-edge, -0.05, -edge], [edge, width + 0.05, edge], width / 9);
  const shape = embed(Float32Array.from(mesh.points), Float32Array.from(mesh.normals), mesh.indices, 1.02 * half);
  cache.set(key, shape);
  return shape;
}

function embed(rest: Float32Array, restNormal: Float32Array, indices: Uint32Array, cellSize: number, spacing = SURFACE_SPACING): BodyShape {
  let reach = 0;
  let height = 0;
  let floor = Infinity;
  for (let p = 0; p < rest.length; p += 3) {
    reach = Math.max(reach, Math.abs(rest[p]), Math.abs(rest[p + 2]));
    floor = Math.min(floor, rest[p + 1]);
  }
  for (let p = 0; p < rest.length; p += 3) {
    rest[p + 1] = Math.max(0, rest[p + 1] - floor);
    height = Math.max(height, rest[p + 1]);
  }
  const half = Math.ceil(reach / cellSize);
  const nx = half * 2;
  const ny = Math.ceil(height / cellSize);
  const grid: CellGrid = {
    origin: [-half * cellSize, 0, -half * cellSize],
    cellSize, nx, ny, nz: nx,
    cellAt: new Int32Array(nx * ny * nx).fill(-1),
  };

  const volumes = cubeVolumes(rest, indices, indices.length, grid);
  const nodeAt = new Map<number, number>();
  const nodeRest: number[] = [];
  const cells: number[] = [];
  const fill: number[] = [];
  volumes.forEach((volume, cube) => {
    if (volume < MIN_FILL) return;
    grid.cellAt[cube] = fill.length;
    fill.push(Math.min(1, volume));
    const i = cube % nx;
    const j = Math.floor(cube / nx) % ny;
    const k = Math.floor(cube / (nx * ny));
    for (let corner = 0; corner < 8; corner++) {
      const x = i + (corner & 1);
      const y = j + ((corner >> 1) & 1);
      const z = k + (corner >> 2);
      const address = x + (nx + 1) * (y + (ny + 1) * z);
      let node = nodeAt.get(address);
      if (node === undefined) {
        node = nodeRest.length / 3;
        nodeAt.set(address, node);
        nodeRest.push(grid.origin[0] + x * cellSize, y * cellSize, grid.origin[2] + z * cellSize);
      }
      cells.push(node);
    }
  });

  const count = rest.length / 3;
  const cell = new Uint32Array(count);
  const uvw = new Float32Array(rest.length);
  const isUsed = (cube: number): boolean => grid.cellAt[cube] >= 0;
  for (let v = 0; v < count; v++) {
    const p = v * 3;
    cell[v] = grid.cellAt[nearestCube(grid, rest[p], rest[p + 1], rest[p + 2], isUsed).cube];
    const node = cells[cell[v] * 8] * 3;
    for (let k = 0; k < 3; k++) uvw[p + k] = (rest[p + k] - nodeRest[node + k]) / cellSize;
  }

  const surface = { rest, restNormal, kind: new Uint8Array(count).fill(SurfaceKind.Skin), indices, ...(spacing !== SURFACE_SPACING && { spacing }) };
  return {
    surface,
    lattice: {
      cellSize,
      nodeRest: Float32Array.from(nodeRest),
      cells: Uint32Array.from(cells),
      fill: Float32Array.from(fill),
    },
    embedding: { cell, uvw },
    volume: surfaceVolume(surface),
  };
}
