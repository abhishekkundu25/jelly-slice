import type { SurfaceHit, Vec3 } from "../../../src/core/types.ts";
import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";
import { pointInCell } from "./surface.ts";

/** Triangles may reach out of the cell of their first vertex by about this share of the cell box. */
const CELL_SLACK = 0.6;

export function raycast(pool: Pool, bodies: readonly Body[], origin: Vec3, direction: Vec3): SurfaceHit | null {
  const length = Math.hypot(...direction);
  if (!(length > 0) || !Number.isFinite(length) || !origin.every(Number.isFinite)) return null;
  const d: Vec3 = [direction[0] / length, direction[1] / length, direction[2] / length];
  const inverse: Vec3 = [1 / d[0], 1 / d[1], 1 / d[2]];
  const { x, cells } = pool;
  const low = [0, 0, 0];
  const high = [0, 0, 0];
  const p = new Float64Array(9);
  let nearest = Infinity;
  let hit: SurfaceHit | null = null;

  for (const body of bodies) {
    const { embedding, surface, lattice } = body.shape;
    for (let k = 0; k < 3; k++) {
      low[k] = body.low[k] - lattice.cellSize;
      high[k] = body.high[k] + lattice.cellSize;
    }
    if (enter(origin, inverse, low, high) >= nearest) continue;
    for (let c = 0; c < body.cellCount; c++) {
      if (body.cellTriangleStart[c] === body.cellTriangleStart[c + 1]) continue;
      low.fill(Infinity);
      high.fill(-Infinity);
      for (let corner = 0; corner < 8; corner++) {
        const o = cells[(body.firstCell + c) * 8 + corner] * 3;
        for (let k = 0; k < 3; k++) {
          low[k] = Math.min(low[k], x[o + k]);
          high[k] = Math.max(high[k], x[o + k]);
        }
      }
      for (let k = 0; k < 3; k++) {
        const slack = CELL_SLACK * (high[k] - low[k]) + 0.02;
        low[k] -= slack;
        high[k] += slack;
      }
      if (enter(origin, inverse, low, high) >= nearest) continue;

      for (let i = body.cellTriangleStart[c]; i < body.cellTriangleStart[c + 1]; i++) {
        const t = body.cellTriangles[i] * 3;
        for (let k = 0; k < 3; k++) {
          const v = surface.indices[t + k];
          pointInCell(x, cells, body.firstCell + embedding.cell[v], embedding.uvw[v * 3], embedding.uvw[v * 3 + 1], embedding.uvw[v * 3 + 2], p, k * 3);
        }
        const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2];
        const vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const facing = nx * d[0] + ny * d[1] + nz * d[2];
        if (facing >= 0) continue;
        const ox = origin[0] - p[0], oy = origin[1] - p[1], oz = origin[2] - p[2];
        const distance = -(nx * ox + ny * oy + nz * oz) / facing;
        if (distance < 0 || distance >= nearest) continue;
        const qx = oy * d[2] - oz * d[1], qy = oz * d[0] - ox * d[2], qz = ox * d[1] - oy * d[0];
        const u = -(vx * qx + vy * qy + vz * qz) / facing;
        const v = (ux * qx + uy * qy + uz * qz) / facing;
        if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
        const area = Math.hypot(nx, ny, nz);
        nearest = distance;
        hit = {
          bodyId: body.id,
          point: [origin[0] + d[0] * distance, origin[1] + d[1] * distance, origin[2] + d[2] * distance],
          normal: [nx / area, ny / area, nz / area],
          distance,
        };
      }
    }
  }
  return hit;
}

/** Distance at which the ray enters the box, 0 from inside, Infinity on a miss. */
function enter(origin: Vec3, inverse: Vec3, low: readonly number[], high: readonly number[]): number {
  let from = 0;
  let to = Infinity;
  for (let k = 0; k < 3; k++) {
    const a = (low[k] - origin[k]) * inverse[k];
    const b = (high[k] - origin[k]) * inverse[k];
    // NaN arises only for a ray inside a slab face, which must not reject the box.
    if (a < b) {
      if (a > from) from = a;
      if (b < to) to = b;
    } else {
      if (b > from) from = b;
      if (a < to) to = a;
    }
  }
  return from <= to ? from : Infinity;
}
