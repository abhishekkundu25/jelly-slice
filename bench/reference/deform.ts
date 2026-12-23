import type { BodyShape, DeformedSurface, Lattice, SurfaceMesh } from "../../src/core/types.ts";

/** Per node: position, then the averaged deformation gradient as its x, y and z columns. */
export const FRAME_SIZE = 12;

let differences = new Float64Array(0);
let present = new Uint8Array(0);
let surfaceFrames = new Float64Array(0);

/**
 * Differences run along lattice edges, forward and backward averaged. Compared with averaging cell
 * centres this leaves the gradient along a cut unchanged when the cells on its far side go away.
 */
export function computeNodeFrames(lattice: Lattice, position: ArrayLike<number>, frames: Float64Array): void {
  const { cells, cellSize } = lattice;
  const nodeCount = lattice.nodeRest.length / 3;
  if (differences.length < nodeCount * 18) {
    differences = new Float64Array(nodeCount * 18);
    present = new Uint8Array(nodeCount * 6);
  }
  present.fill(0, 0, nodeCount * 6);
  for (let c = 0; c < cells.length; c += 8) {
    for (let axis = 0; axis < 3; axis++) {
      const bit = 1 << axis;
      for (let corner = 0; corner < 8; corner++) {
        if (corner & bit) continue;
        const low = cells[c + corner];
        const high = cells[c + corner + bit];
        const forward = low * 6 + axis;
        const backward = high * 6 + axis + 3;
        if (present[forward] && present[backward]) continue;
        present[forward] = present[backward] = 1;
        for (let k = 0; k < 3; k++) {
          const slope = (position[high * 3 + k] - position[low * 3 + k]) / cellSize;
          differences[forward * 3 + k] = slope;
          differences[backward * 3 + k] = slope;
        }
      }
    }
  }
  for (let n = 0; n < nodeCount; n++) {
    const f = n * FRAME_SIZE;
    frames[f] = position[n * 3];
    frames[f + 1] = position[n * 3 + 1];
    frames[f + 2] = position[n * 3 + 2];
    for (let axis = 0; axis < 3; axis++) {
      const forward = n * 6 + axis;
      const backward = forward + 3;
      const count = present[forward] + present[backward];
      for (let k = 0; k < 3; k++) {
        const sum =
          (present[forward] ? differences[forward * 3 + k] : 0) +
          (present[backward] ? differences[backward * 3 + k] : 0);
        frames[f + 3 + axis * 3 + k] = count === 0 ? (k === axis ? 1 : 0) : sum / count;
      }
    }
  }
}

/** Trilinear blend of the 8 node frames of a cell. */
export function sampleFrame(
  frames: Float64Array, cells: Uint32Array, cell: number, u: number, v: number, w: number, out: Float64Array,
): void {
  out.fill(0, 0, FRAME_SIZE);
  for (let corner = 0; corner < 8; corner++) {
    const weight = (corner & 1 ? u : 1 - u) * (corner & 2 ? v : 1 - v) * (corner & 4 ? w : 1 - w);
    const f = cells[cell * 8 + corner] * FRAME_SIZE;
    for (let k = 0; k < FRAME_SIZE; k++) out[k] += weight * frames[f + k];
  }
}

export function deformSurface(shape: BodyShape, nodePosition: Float32Array, out: DeformedSurface): void {
  const { lattice, embedding, surface } = shape;
  const needed = lattice.nodeRest.length * 4;
  if (surfaceFrames.length < needed) surfaceFrames = new Float64Array(needed);
  computeNodeFrames(lattice, nodePosition, surfaceFrames);
  const frames = surfaceFrames;
  const cells = lattice.cells;
  const { cell, uvw } = embedding;
  const { restNormal } = surface;
  const { position, normal } = out;

  for (let i = 0, i3 = 0; i < cell.length; i++, i3 += 3) {
    const u = uvw[i3];
    const v = uvw[i3 + 1];
    const w = uvw[i3 + 2];
    const c = cell[i] * 8;
    const v0w0 = (1 - v) * (1 - w);
    const v1w0 = v * (1 - w);
    const v0w1 = (1 - v) * w;
    const v1w1 = v * w;
    let px = 0, py = 0, pz = 0;
    let ax = 0, ay = 0, az = 0;
    let bx = 0, by = 0, bz = 0;
    let cx = 0, cy = 0, cz = 0;
    for (let corner = 0; corner < 8; corner++) {
      const plane = corner < 4 ? (corner < 2 ? v0w0 : v1w0) : corner < 6 ? v0w1 : v1w1;
      const weight = corner & 1 ? plane * u : plane * (1 - u);
      const f = cells[c + corner] * 12;
      px += weight * frames[f];
      py += weight * frames[f + 1];
      pz += weight * frames[f + 2];
      ax += weight * frames[f + 3];
      ay += weight * frames[f + 4];
      az += weight * frames[f + 5];
      bx += weight * frames[f + 6];
      by += weight * frames[f + 7];
      bz += weight * frames[f + 8];
      cx += weight * frames[f + 9];
      cy += weight * frames[f + 10];
      cz += weight * frames[f + 11];
    }
    position[i3] = px;
    position[i3 + 1] = py;
    position[i3 + 2] = pz;

    const rx = restNormal[i3];
    const ry = restNormal[i3 + 1];
    const rz = restNormal[i3 + 2];
    const nx = rx * (by * cz - bz * cy) + ry * (cy * az - cz * ay) + rz * (ay * bz - az * by);
    const ny = rx * (bz * cx - bx * cz) + ry * (cz * ax - cx * az) + rz * (az * bx - ax * bz);
    const nz = rx * (bx * cy - by * cx) + ry * (cx * ay - cy * ax) + rz * (ax * by - ay * bx);
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (length > 1e-9 && length < Infinity) {
      normal[i3] = nx / length;
      normal[i3 + 1] = ny / length;
      normal[i3 + 2] = nz / length;
    } else {
      normal[i3] = rx;
      normal[i3 + 1] = ry;
      normal[i3 + 2] = rz;
    }
  }
}

export function surfaceVolume(surface: SurfaceMesh): number {
  return enclosedVolume(surface.rest, surface.indices, surface.indices.length);
}

export function enclosedVolume(points: ArrayLike<number>, indices: ArrayLike<number>, indexCount: number): number {
  let sum = 0;
  for (let i = 0; i < indexCount; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    sum +=
      points[a] * (points[b + 1] * points[c + 2] - points[b + 2] * points[c + 1]) +
      points[a + 1] * (points[b + 2] * points[c] - points[b] * points[c + 2]) +
      points[a + 2] * (points[b] * points[c + 1] - points[b + 1] * points[c]);
  }
  return sum / 6;
}
