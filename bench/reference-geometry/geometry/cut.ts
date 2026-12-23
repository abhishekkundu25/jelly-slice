import { SurfaceKind } from "../../../src/core/types.ts";
import type { BodyShape, BodyState, CutPiece, CutPlane, CutResult, WeldPair } from "../../../src/core/types.ts";
import { capLoops } from "./cap.ts";
import type { Cap } from "./cap.ts";
import {
  changeSide, classifyPoints, clipSurface, embedPoints, findPatches, weldSurface,
} from "./clip.ts";
import type { ClippedSurface, WeldedSurface } from "./clip.ts";
import { computeNodeFrames, enclosedVolume, FRAME_SIZE, sampleFrame } from "./deform.ts";
import { createFracture } from "./fracture.ts";
import type { Fracture } from "./fracture.ts";
import { cubeVolumes, MIN_FILL, nearestCube } from "./lattice.ts";
import { SURFACE_SPACING } from "./mould.ts";
import { createSets, createSource, findSet, joinSets } from "./points.ts";
import type { PointSet, Source } from "./points.ts";

/** Pieces smaller or thinner than this stay part of their neighbour across the cut. */
const MIN_PIECE_VOLUME = 0.0012;
const MIN_PIECE_THICKNESS = 0.01;
const MAX_ATTEMPTS = 8;
/** Offsets along the normal to try when folds in the jelly tangle the outline of a cut. */
const RETRY_SHIFTS = [0, 0.4 * SURFACE_SPACING, -0.4 * SURFACE_SPACING, 1.2 * SURFACE_SPACING, -1.2 * SURFACE_SPACING];
/** A vertex whose own cell went away may bind to a neighbour this far outside it, in cells. */
const REBIND_REACH = 0.03;
/** Largest change of a rest normal, as a tangent, that hides the seam of a fresh cut. */
const MAX_NORMAL_SHIFT = 0.35;

interface Group {
  readonly side: 1 | -1;
  readonly triangles: number[];
  readonly caps: number[];
}

export function cutBody(state: BodyState, plane: CutPlane): CutResult | null {
  if (!state.position.every(Number.isFinite)) return null;
  const source = createSource(state);
  const welded = weldSurface(state.shape.surface);
  const points = embedPoints(source, welded);
  for (const shift of RETRY_SHIFTS) {
    const outcome = cutOnce(source, welded, points, createFracture(shiftPlane(plane, shift)));
    if (outcome !== "tangled") return outcome;
  }
  return null;
}

function shiftPlane(plane: CutPlane, shift: number): CutPlane {
  const { origin, normal } = plane;
  return {
    ...plane,
    origin: [origin[0] + shift * normal[0], origin[1] + shift * normal[1], origin[2] + shift * normal[2]],
  };
}

/** Returns null when there is nothing to cut off, "tangled" when no clean face could be made here. */
function cutOnce(
  source: Source, welded: WeldedSurface, points: PointSet, fracture: Fracture,
): CutResult | "tangled" | null {
  points.count = welded.pointCount;
  const distance = classifyPoints(fracture, points, welded.corners);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const patches = findPatches(distance, welded.corners);
    if (!patches) return null;
    const clipped = clipSurface(source, welded, points, fracture, distance, patches);
    const caps = capLoops(source, clipped, fracture);
    if (!caps) return "tangled";
    const { groups, sets } = groupPatches(clipped, caps, distance);
    const dust = findDust(clipped, caps, groups);
    if (dust.size === 0) {
      const result = buildPieces(source, clipped, caps, groups, sets, fracture);
      return result.pieces.every((piece) => isFilled(piece.shape)) ? result : "tangled";
    }
    for (let p = 0; p < distance.length; p++) {
      if (dust.has(findSet(sets, patches[p]))) changeSide(distance, p);
    }
  }
  return null;
}

/** False if part of the piece lies outside its lattice, as when a cap bulges out of crushed cells. */
function isFilled(shape: BodyShape): boolean {
  const { fill, cellSize } = shape.lattice;
  let sum = 0;
  for (const part of fill) sum += part;
  const slack = 0.008 * shape.volume + fill.length * MIN_FILL * cellSize ** 3;
  return Math.abs(sum * cellSize ** 3 - shape.volume) < slack;
}

function groupPatches(
  clipped: ClippedSurface, caps: readonly Cap[], distance: Float64Array,
): { groups: Map<number, Group>; sets: Int32Array } {
  const { loopPatches, trianglePatch, corners } = clipped;
  const sets = createSets(distance.length);
  for (const cap of caps) {
    for (const loop of cap.loops) {
      joinSets(sets, loopPatches[cap.loops[0]].positive, loopPatches[loop].positive);
      joinSets(sets, loopPatches[cap.loops[0]].negative, loopPatches[loop].negative);
    }
  }
  const groups = new Map<number, Group>();
  const groupOf = (patch: number): Group => {
    const root = findSet(sets, patch);
    let group = groups.get(root);
    if (!group) groups.set(root, (group = { side: distance[root] < 0 ? -1 : 1, triangles: [], caps: [] }));
    return group;
  };
  for (let t = 0; t < clipped.triangleCount; t++) {
    if (corners[t * 3] >= 0) groupOf(trianglePatch[t]).triangles.push(t);
  }
  caps.forEach((cap, c) => {
    groupOf(loopPatches[cap.loops[0]].positive).caps.push(c);
    groupOf(loopPatches[cap.loops[0]].negative).caps.push(c);
  });
  return { groups, sets };
}

/** Roots of the groups on one side that are too small to be bodies. */
function findDust(clipped: ClippedSurface, caps: readonly Cap[], groups: Map<number, Group>): Set<number> {
  const { rest } = clipped.points;
  const measure = (corners: ArrayLike<number>, i: number): { volume: number; area: number } => {
    const a = corners[i] * 3, b = corners[i + 1] * 3, c = corners[i + 2] * 3;
    const ux = rest[b] - rest[a], uy = rest[b + 1] - rest[a + 1], uz = rest[b + 2] - rest[a + 2];
    const vx = rest[c] - rest[a], vy = rest[c + 1] - rest[a + 1], vz = rest[c + 2] - rest[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    return {
      volume: (x * rest[a] + y * rest[a + 1] + z * rest[a + 2]) / 6,
      area: Math.sqrt(x * x + y * y + z * z) / 2,
    };
  };
  const capSizes = caps.map((cap) => {
    let volume = 0;
    let area = 0;
    for (let i = 0; i < cap.triangles.length; i += 3) {
      const part = measure(cap.triangles, i);
      volume += part.volume;
      area += part.area;
    }
    return { volume, area };
  });
  for (const side of [1, -1]) {
    const dust = new Set<number>();
    for (const [root, group] of groups) {
      if (group.side !== side) continue;
      let volume = 0;
      let area = 0;
      for (const t of group.triangles) {
        const part = measure(clipped.corners, t * 3);
        volume += part.volume;
        area += part.area;
      }
      for (const c of group.caps) {
        volume -= side * capSizes[c].volume;
        area += capSizes[c].area;
      }
      if (volume < MIN_PIECE_VOLUME || (2 * volume) / area < MIN_PIECE_THICKNESS) dust.add(root);
    }
    if (dust.size > 0) return dust;
  }
  return new Set();
}

function buildPieces(
  source: Source, clipped: ClippedSurface, caps: readonly Cap[], groups: Map<number, Group>,
  sets: Int32Array, fracture: Fracture,
): CutResult {
  const sourceFrames = new Float64Array((source.state.position.length / 3) * FRAME_SIZE);
  computeNodeFrames(source.state.shape.lattice, source.state.position, sourceFrames);
  const capKind = fracture.reach > 0 ? SurfaceKind.Torn : SurfaceKind.Cut;
  const capNormals = computeCapNormals(clipped, fracture);
  const roots = [...groups.keys()];
  const pieces = roots.map((root) =>
    buildPiece(source, clipped, caps, groups.get(root)!, capNormals, capKind, sourceFrames),
  );

  const nodeCount = source.state.position.length / 3;
  const copies = pieces.map((piece) => {
    const copy = new Int32Array(nodeCount).fill(-1);
    piece.sourceNode.forEach((from, node) => (copy[from] = node));
    return copy;
  });
  const welds: WeldPair[] = [];
  const joined = new Set<number>();
  for (const cap of caps) {
    const { positive, negative } = clipped.loopPatches[cap.loops[0]];
    const pieceA = roots.indexOf(findSet(sets, positive));
    const pieceB = roots.indexOf(findSet(sets, negative));
    const key = pieceA * roots.length + pieceB;
    if (joined.has(key)) continue;
    joined.add(key);
    pieces[pieceA].sourceNode.forEach((from, nodeA) => {
      const nodeB = copies[pieceB][from];
      if (nodeB >= 0) welds.push({ pieceA, nodeA, pieceB, nodeB });
    });
  }
  return { pieces, welds };
}

function buildPiece(
  source: Source, clipped: ClippedSurface, caps: readonly Cap[], group: Group, capNormals: Float64Array,
  capKind: number, sourceFrames: Float64Array,
): CutPiece {
  const { points, corners, cornerVertex } = clipped;
  const { side } = group;
  const capCorners = group.caps.reduce((sum, c) => sum + caps[c].triangles.length, 0);
  const indices = new Uint32Array(group.triangles.length * 3 + capCorners);
  /** Point of every new vertex, skin first. */
  const vertexPoint: number[] = [];
  const vertexFrom: number[] = [];
  let used = 0;

  const newVertex = new Int32Array(clipped.vertexKind.length).fill(-1);
  for (const t of group.triangles) {
    for (let i = t * 3; i < t * 3 + 3; i++) {
      const old = cornerVertex[i];
      if (newVertex[old] < 0) {
        newVertex[old] = vertexPoint.length;
        vertexPoint.push(corners[i]);
        vertexFrom.push(old);
      }
      indices[used++] = newVertex[old];
    }
  }
  const skinCount = vertexPoint.length;
  const capVertex = new Int32Array(points.count).fill(-1);
  for (const c of group.caps) {
    const { triangles } = caps[c];
    for (let i = 0; i < triangles.length; i++) {
      const p = triangles[side < 0 ? i : i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1];
      if (capVertex[p] < 0) {
        capVertex[p] = vertexPoint.length;
        vertexPoint.push(p);
      }
      indices[used++] = capVertex[p];
    }
  }

  const count = vertexPoint.length;
  const rest = new Float32Array(count * 3);
  vertexPoint.forEach((p, v) => {
    for (let k = 0; k < 3; k++) rest[v * 3 + k] = points.rest[p * 3 + k];
  });
  const kind = new Uint8Array(count).fill(capKind);
  for (let v = 0; v < skinCount; v++) kind[v] = clipped.vertexKind[vertexFrom[v]];

  const { lattice, embedding, sourceNode } = buildLattice(source, clipped, vertexPoint, rest, indices);
  const position = new Float64Array(sourceNode.length * 3);
  sourceNode.forEach((from, node) => {
    for (let k = 0; k < 3; k++) position[node * 3 + k] = source.state.position[from * 3 + k];
  });
  const frames = new Float64Array(sourceNode.length * FRAME_SIZE);
  computeNodeFrames(lattice, position, frames);

  const restNormal = new Float32Array(count * 3);
  for (let v = 0; v < skinCount; v++) {
    for (let k = 0; k < 3; k++) restNormal[v * 3 + k] = clipped.vertexNormal[vertexFrom[v] * 3 + k];
  }
  matchSeamNormals(source, clipped, vertexPoint, skinCount, sourceFrames, sourceNode, frames, lattice.cells, embedding, restNormal);
  setCapNormals(capNormals, side, vertexPoint, skinCount, indices, frames, lattice.cells, embedding, rest, restNormal);

  const surface = { rest, restNormal, kind, indices };
  const shape: BodyShape = {
    surface, lattice, embedding, volume: enclosedVolume(rest, indices, indices.length),
  };
  return { shape, sourceNode, side };
}

function buildLattice(
  source: Source, clipped: ClippedSurface, vertexPoint: readonly number[], rest: Float32Array, indices: Uint32Array,
): Pick<BodyShape, "lattice" | "embedding"> & { sourceNode: Uint32Array } {
  const { points } = clipped;
  const { grid } = source;
  const old = source.state.shape.lattice;
  const oldCount = old.fill.length;
  const volumes = cubeVolumes(rest, indices, indices.length, grid);
  const cellFill = new Float64Array(oldCount);
  volumes.forEach((volume, cube) => {
    if (grid.cellAt[cube] >= 0 && volume >= MIN_FILL) cellFill[grid.cellAt[cube]] = Math.min(1, volume);
  });
  const hasJelly = (cube: number): boolean => grid.cellAt[cube] >= 0 && cellFill[grid.cellAt[cube]] > 0;
  const cell = new Uint32Array(vertexPoint.length);
  vertexPoint.forEach((p, v) => {
    let c = points.cell[p];
    if (cellFill[c] === 0) {
      const near = nearestCube(grid, rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2], hasJelly);
      if (near.excess < REBIND_REACH) c = grid.cellAt[near.cube];
      else cellFill[c] = MIN_FILL;
    }
    cell[v] = c;
  });

  const newCell = new Int32Array(oldCount).fill(-1);
  const newNode = new Int32Array(old.nodeRest.length / 3).fill(-1);
  const cells: number[] = [];
  const fill: number[] = [];
  const sourceNode: number[] = [];
  for (let c = 0; c < oldCount; c++) {
    if (cellFill[c] === 0) continue;
    newCell[c] = fill.length;
    fill.push(cellFill[c]);
    for (let corner = 0; corner < 8; corner++) {
      const from = old.cells[c * 8 + corner];
      if (newNode[from] < 0) {
        newNode[from] = sourceNode.length;
        sourceNode.push(from);
      }
      cells.push(newNode[from]);
    }
  }
  const nodeRest = new Float32Array(sourceNode.length * 3);
  sourceNode.forEach((from, node) => {
    for (let k = 0; k < 3; k++) nodeRest[node * 3 + k] = old.nodeRest[from * 3 + k];
  });

  const uvw = new Float32Array(rest.length);
  for (let v = 0; v < cell.length; v++) {
    const isMoved = cell[v] !== points.cell[vertexPoint[v]];
    const node = old.cells[cell[v] * 8] * 3;
    for (let k = 0; k < 3; k++) {
      uvw[v * 3 + k] = isMoved
        ? (rest[v * 3 + k] - old.nodeRest[node + k]) / old.cellSize
        : points.uvw[vertexPoint[v] * 3 + k];
    }
    cell[v] = newCell[cell[v]];
  }
  return {
    lattice: {
      cellSize: old.cellSize, nodeRest, cells: Uint32Array.from(cells), fill: Float32Array.from(fill),
    },
    embedding: { cell, uvw },
    sourceNode: Uint32Array.from(sourceNode),
  };
}

/**
 * Nodes at the cut have lost neighbours, which shifts their averaged gradients. Rest normals there
 * absorb the difference, so the skin looks the same just before and just after the cut.
 */
function matchSeamNormals(
  source: Source, clipped: ClippedSurface, vertexPoint: readonly number[], skinCount: number,
  sourceFrames: Float64Array, sourceNode: Uint32Array, frames: Float64Array, cells: Uint32Array,
  embedding: BodyShape["embedding"], restNormal: Float32Array,
): void {
  const { points } = clipped;
  const isChanged = new Uint8Array(sourceNode.length);
  sourceNode.forEach((from, node) => {
    for (let k = 3; k < FRAME_SIZE; k++) {
      if (Math.abs(frames[node * FRAME_SIZE + k] - sourceFrames[from * FRAME_SIZE + k]) > 1e-6) isChanged[node] = 1;
    }
  });
  const cellCount = cells.length / 8;
  const isAffected = new Uint8Array(cellCount);
  for (let i = 0; i < cells.length; i++) if (isChanged[cells[i]]) isAffected[i >> 3] = 1;

  const before = new Float64Array(FRAME_SIZE);
  const after = new Float64Array(FRAME_SIZE);
  const world = new Float64Array(3);
  const { uvw, cell } = embedding;
  const oldCells = source.state.shape.lattice.cells;
  for (let v = 0; v < skinCount; v++) {
    if (!isAffected[cell[v]]) continue;
    const i = v * 3;
    const p = vertexPoint[v];
    sampleFrame(sourceFrames, oldCells, points.cell[p], points.uvw[p * 3], points.uvw[p * 3 + 1], points.uvw[p * 3 + 2], before);
    sampleFrame(frames, cells, cell[v], uvw[i], uvw[i + 1], uvw[i + 2], after);
    const x = restNormal[i], y = restNormal[i + 1], z = restNormal[i + 2];
    applyCofactor(before, x, y, z, world);
    let nx = after[3] * world[0] + after[4] * world[1] + after[5] * world[2];
    let ny = after[6] * world[0] + after[7] * world[1] + after[8] * world[2];
    let nz = after[9] * world[0] + after[10] * world[1] + after[11] * world[2];
    const along = nx * x + ny * y + nz * z;
    if (!(along > 0)) continue;
    nx = nx / along - x;
    ny = ny / along - y;
    nz = nz / along - z;
    const shift = Math.sqrt(nx * nx + ny * ny + nz * nz);
    const scale = shift > MAX_NORMAL_SHIFT ? MAX_NORMAL_SHIFT / shift : 1;
    setUnit(restNormal, i, x + scale * nx, y + scale * ny, z + scale * nz);
  }
}

function applyCofactor(frame: Float64Array, x: number, y: number, z: number, out: Float64Array): void {
  const ax = frame[3], ay = frame[4], az = frame[5];
  const bx = frame[6], by = frame[7], bz = frame[8];
  const cx = frame[9], cy = frame[10], cz = frame[11];
  out[0] = x * (by * cz - bz * cy) + y * (cy * az - cz * ay) + z * (ay * bz - az * by);
  out[1] = x * (bz * cx - bx * cz) + y * (cz * ax - cx * az) + z * (az * bx - ax * bz);
  out[2] = x * (bx * cy - by * cx) + y * (cx * ay - cy * ax) + z * (ax * by - ay * bx);
}

function setUnit(out: Float32Array, i: number, x: number, y: number, z: number): boolean {
  const length = Math.sqrt(x * x + y * y + z * z);
  if (!(length > 1e-12)) return false;
  out[i] = x / length;
  out[i + 1] = y / length;
  out[i + 2] = z / length;
  return true;
}

/** World normals of the fracture at every point of the cut, towards the positive side. */
function computeCapNormals(clipped: ClippedSurface, fracture: Fracture): Float64Array {
  const { points, firstCutPoint } = clipped;
  const { origin, normal, tangentU, tangentV, reach } = fracture;
  const normals = new Float64Array(points.count * 3);
  const step = 2e-3;
  for (let p = firstCutPoint * 3; p < normals.length; p += 3) {
    let slopeU = 0;
    let slopeV = 0;
    if (reach > 0) {
      const x = points.world[p] - origin[0], y = points.world[p + 1] - origin[1], z = points.world[p + 2] - origin[2];
      const u = x * tangentU[0] + y * tangentU[1] + z * tangentU[2];
      const v = x * tangentV[0] + y * tangentV[1] + z * tangentV[2];
      const here = fracture.height(u, v);
      slopeU = (fracture.height(u + step, v) - here) / step;
      slopeV = (fracture.height(u, v + step) - here) / step;
    }
    for (let k = 0; k < 3; k++) normals[p + k] = normal[k] - slopeU * tangentU[k] - slopeV * tangentV[k];
  }
  return normals;
}

/**
 * Pulls the world normals of the cut back to rest space with the same gradients that deformSurface
 * uses. Falls back to the normal of the rest triangles where the cells are crushed.
 */
function setCapNormals(
  capNormals: Float64Array, side: 1 | -1, vertexPoint: readonly number[], skinCount: number,
  indices: Uint32Array, frames: Float64Array, cells: Uint32Array, embedding: BodyShape["embedding"],
  rest: Float32Array, restNormal: Float32Array,
): void {
  const flat = new Float64Array(vertexPoint.length * 3);
  for (let i = 0; i < indices.length; i += 3) {
    if (indices[i] < skinCount) continue;
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ux = rest[b] - rest[a], uy = rest[b + 1] - rest[a + 1], uz = rest[b + 2] - rest[a + 2];
    const vx = rest[c] - rest[a], vy = rest[c + 1] - rest[a + 1], vz = rest[c + 2] - rest[a + 2];
    for (const corner of [a, b, c]) {
      flat[corner] += uy * vz - uz * vy;
      flat[corner + 1] += uz * vx - ux * vz;
      flat[corner + 2] += ux * vy - uy * vx;
    }
  }

  const frame = new Float64Array(FRAME_SIZE);
  const { uvw, cell } = embedding;
  for (let v = skinCount; v < vertexPoint.length; v++) {
    const i = v * 3;
    const p = vertexPoint[v] * 3;
    const nx = -side * capNormals[p];
    const ny = -side * capNormals[p + 1];
    const nz = -side * capNormals[p + 2];
    sampleFrame(frames, cells, cell[v], uvw[i], uvw[i + 1], uvw[i + 2], frame);
    const isSet = setUnit(
      restNormal, i,
      frame[3] * nx + frame[4] * ny + frame[5] * nz,
      frame[6] * nx + frame[7] * ny + frame[8] * nz,
      frame[9] * nx + frame[10] * ny + frame[11] * nz,
    );
    const agreement = restNormal[i] * flat[i] + restNormal[i + 1] * flat[i + 1] + restNormal[i + 2] * flat[i + 2];
    const size = Math.sqrt(flat[i] ** 2 + flat[i + 1] ** 2 + flat[i + 2] ** 2);
    if (isSet && agreement > 0.75 * size) continue;
    if (!setUnit(restNormal, i, flat[i], flat[i + 1], flat[i + 2]) && !isSet) restNormal[i + 1] = 1;
  }
}
