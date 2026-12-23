import type { SurfaceMesh } from "../../../src/core/types.ts";
import type { Fracture } from "./fracture.ts";
import { SURFACE_SPACING } from "./mould.ts";
import {
  createPoints, createSets, distanceBetween, findSet, joinSets, placePoint, reservePoints, updateWorld,
} from "./points.ts";
import type { PointSet, Source } from "./points.ts";

/** Vertices that share a rest position are one point. A vertex adds the normal and kind of a side. */
export interface WeldedSurface {
  readonly pointCount: number;
  /** Vertex to point. */
  readonly pointOf: Int32Array;
  /** Point to its first vertex. */
  readonly vertexOf: Int32Array;
  /** Point per triangle corner. */
  readonly corners: Int32Array;
}

/** The whole surface with the cut line inserted as a chain of edges. Not yet separated. */
export interface ClippedSurface {
  readonly points: PointSet;
  /** Points from here on lie on the cut line. */
  readonly firstCutPoint: number;
  readonly vertexNormal: Float64Array;
  readonly vertexKind: Uint8Array;
  readonly triangleCount: number;
  /** Point per triangle corner. A removed triangle starts with -1. */
  readonly corners: Int32Array;
  readonly cornerVertex: Int32Array;
  /** Patch root per triangle: a connected part of the old surface on one side. */
  readonly trianglePatch: Int32Array;
  /** Closed loops of points. The skin on the positive side runs along them in this direction. */
  readonly loops: readonly (readonly number[])[];
  /** Per loop, the patches that it borders. */
  readonly loopPatches: readonly { readonly positive: number; readonly negative: number }[];
}

const NEAR_PLANE = 0.1 * SURFACE_SPACING;
const SMALLEST_PATCH = 6;
const MERGE_ALONG = 0.45 * SURFACE_SPACING;
const MERGE_ACROSS = 0.4 * SURFACE_SPACING;

export function weldSurface(surface: SurfaceMesh): WeldedSurface {
  const { rest, indices } = surface;
  const vertexCount = rest.length / 3;
  const bits = new Uint32Array(rest.buffer, rest.byteOffset, rest.length);
  let size = 16;
  while (size < vertexCount * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const pointOf = new Int32Array(vertexCount);
  const vertexOf = new Int32Array(vertexCount);
  let pointCount = 0;
  for (let v = 0; v < vertexCount; v++) {
    const i = v * 3;
    let h = Math.imul(bits[i], 73856093) ^ Math.imul(bits[i + 1], 19349663) ^ Math.imul(bits[i + 2], 83492791);
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    let slot = (h ^ (h >>> 13)) & (size - 1);
    for (;;) {
      const p = table[slot];
      if (p < 0) {
        table[slot] = pointCount;
        vertexOf[pointCount] = v;
        pointOf[v] = pointCount++;
        break;
      }
      const o = vertexOf[p] * 3;
      if (rest[o] === rest[i] && rest[o + 1] === rest[i + 1] && rest[o + 2] === rest[i + 2]) {
        pointOf[v] = p;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  const corners = new Int32Array(indices.length);
  for (let i = 0; i < indices.length; i++) corners[i] = pointOf[indices[i]];
  return { pointCount, pointOf, vertexOf, corners };
}

export function embedPoints(source: Source, welded: WeldedSurface): PointSet {
  const { surface, embedding } = source.state.shape;
  const points = createPoints(welded.pointCount + 1024);
  points.count = welded.pointCount;
  for (let p = 0; p < welded.pointCount; p++) {
    const v = welded.vertexOf[p];
    points.cell[p] = embedding.cell[v];
    for (let k = 0; k < 3; k++) {
      points.rest[p * 3 + k] = surface.rest[v * 3 + k];
      points.uvw[p * 3 + k] = embedding.uvw[v * 3 + k];
    }
    updateWorld(source, points, p);
  }
  return points;
}

export function signedDistance(fracture: Fracture, world: Float64Array, p: number): number {
  const { origin, normal, tangentU, tangentV, reach } = fracture;
  const x = world[p * 3] - origin[0];
  const y = world[p * 3 + 1] - origin[1];
  const z = world[p * 3 + 2] - origin[2];
  const plain = x * normal[0] + y * normal[1] + z * normal[2];
  if (reach === 0 || Math.abs(plain) > reach + 0.1) return plain;
  const u = x * tangentU[0] + y * tangentU[1] + z * tangentU[2];
  const v = x * tangentV[0] + y * tangentV[1] + z * tangentV[2];
  return plain - fracture.height(u, v);
}

/**
 * Distance of every point. Where a stretch of surface hugs the plane, as when the same cut is made
 * twice, rounding would scatter the signs, so all of it goes to the side that surrounds it.
 */
export function classifyPoints(fracture: Fracture, points: PointSet, corners: Int32Array): Float64Array {
  const distance = new Float64Array(points.count);
  let nearCount = 0;
  for (let p = 0; p < points.count; p++) {
    distance[p] = signedDistance(fracture, points.world, p);
    if (Math.abs(distance[p]) < NEAR_PLANE) nearCount++;
  }
  if (nearCount < SMALLEST_PATCH) return distance;
  const clusters = createSets(points.count);
  const votes = new Float64Array(points.count);
  const isNear = (p: number): boolean => Math.abs(distance[p]) < NEAR_PLANE;
  const forEachEdge = (visit: (a: number, b: number) => void): void => {
    for (let i = 0; i < corners.length; i++) visit(corners[i], corners[i % 3 === 2 ? i - 2 : i + 1]);
  };
  forEachEdge((a, b) => {
    if (isNear(a) && isNear(b)) joinSets(clusters, a, b);
  });
  forEachEdge((a, b) => {
    if (isNear(a) && !isNear(b)) votes[findSet(clusters, a)] += Math.sign(distance[b]);
  });
  const sizes = new Int32Array(points.count);
  for (let p = 0; p < points.count; p++) if (isNear(p)) sizes[findSet(clusters, p)]++;
  for (let p = 0; p < points.count; p++) {
    if (!isNear(p)) continue;
    const root = findSet(clusters, p);
    if (sizes[root] >= SMALLEST_PATCH) distance[p] = votes[root] < 0 ? -NEAR_PLANE : NEAR_PLANE;
  }
  return distance;
}

export function changeSide(distance: Float64Array, p: number): void {
  distance[p] = distance[p] < 0 ? NEAR_PLANE : -NEAR_PLANE;
}

/**
 * Labels the connected parts of the surface on each side. Specks of a few points change sides until
 * none are left. Returns null when everything is on one side.
 */
export function findPatches(distance: Float64Array, corners: Int32Array): Int32Array | null {
  for (;;) {
    const patches = createSets(distance.length);
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i];
      const b = corners[i % 3 === 2 ? i - 2 : i + 1];
      if (a < b && distance[a] < 0 === distance[b] < 0) joinSets(patches, a, b);
    }
    const sizes = new Int32Array(distance.length);
    let positive = 0;
    for (let p = 0; p < distance.length; p++) {
      patches[p] = findSet(patches, p);
      sizes[patches[p]]++;
      if (distance[p] >= 0) positive++;
    }
    if (positive === 0 || positive === distance.length) return null;
    const isSpeck = (p: number, wantPositive: boolean): boolean =>
      sizes[patches[p]] < SMALLEST_PATCH && distance[p] >= 0 === wantPositive;
    const specks: number[] = [];
    for (let p = 0; p < distance.length; p++) if (isSpeck(p, true)) specks.push(p);
    if (specks.length === 0) {
      for (let p = 0; p < distance.length; p++) if (isSpeck(p, false)) specks.push(p);
    }
    if (specks.length === 0) return patches;
    for (const p of specks) changeSide(distance, p);
  }
}

export function clipSurface(
  source: Source, welded: WeldedSurface, points: PointSet, fracture: Fracture,
  distance: Float64Array, patches: Int32Array,
): ClippedSurface {
  const { surface } = source.state.shape;
  const firstCutPoint = welded.pointCount;
  points.count = firstCutPoint;
  const oldCorners = welded.corners;
  let crossed = 0;
  for (let i = 0; i < oldCorners.length; i += 3) {
    const a = distance[oldCorners[i]] < 0;
    if (a !== distance[oldCorners[i + 1]] < 0 || a !== distance[oldCorners[i + 2]] < 0) crossed++;
  }
  reservePoints(points, crossed * 2);
  const vertexCapacity = surface.kind.length + crossed * 2;
  const vertexNormal = new Float64Array(vertexCapacity * 3);
  const vertexKind = new Uint8Array(vertexCapacity);
  vertexNormal.set(surface.restNormal);
  vertexKind.set(surface.kind);
  let vertexCount = surface.kind.length;
  const corners = new Int32Array(oldCorners.length + crossed * 6);
  const cornerVertex = new Int32Array(corners.length);
  const trianglePatch = new Int32Array(corners.length / 3);
  let triangleCount = 0;

  const pointOnEdge = new Map<number, number>();
  const vertexOnEdge = new Map<number, number>();
  const share: number[] = [];
  const following: number[] = [];
  const borders: { positive: number; negative: number }[] = [];

  const crossPoint = (a: number, b: number): number => {
    if (a > b) [a, b] = [b, a];
    const key = a * firstCutPoint + b;
    const known = pointOnEdge.get(key);
    if (known !== undefined) return known;
    const p = points.count++;
    let low = 0;
    let high = 1;
    let atLow = distance[a];
    let atHigh = distance[b];
    let t = atLow / (atLow - atHigh);
    for (let step = 0; ; step++) {
      t = Math.min(0.99, Math.max(0.01, t));
      const { rest } = points;
      placePoint(
        source, points, p,
        rest[a * 3] + t * (rest[b * 3] - rest[a * 3]),
        rest[a * 3 + 1] + t * (rest[b * 3 + 1] - rest[a * 3 + 1]),
        rest[a * 3 + 2] + t * (rest[b * 3 + 2] - rest[a * 3 + 2]),
        points.cell[a],
      );
      if (step === 2) break;
      const here = signedDistance(fracture, points.world, p);
      if (Math.abs(here) < 1e-6) break;
      if (here < 0 === distance[a] < 0) {
        low = t;
        atLow = here;
      } else {
        high = t;
        atHigh = here;
      }
      t = low + ((high - low) * atLow) / (atLow - atHigh);
    }
    pointOnEdge.set(key, p);
    share.push(t);
    following.push(-1);
    borders.push(
      distance[a] < 0
        ? { positive: patches[b], negative: patches[a] }
        : { positive: patches[a], negative: patches[b] },
    );
    return p;
  };

  const crossVertex = (i: number, j: number, p: number): number => {
    let a = surface.indices[i];
    let b = surface.indices[j];
    if (oldCorners[i] > oldCorners[j]) [a, b] = [b, a];
    const key = a * surface.kind.length + b;
    const known = vertexOnEdge.get(key);
    if (known !== undefined) return known;
    const vertex = vertexCount++;
    const t = share[p - firstCutPoint];
    let length = 0;
    for (let k = 0; k < 3; k++) {
      const value = (1 - t) * vertexNormal[a * 3 + k] + t * vertexNormal[b * 3 + k];
      vertexNormal[vertex * 3 + k] = value;
      length += value * value;
    }
    length = Math.sqrt(length);
    for (let k = 0; k < 3; k++) {
      vertexNormal[vertex * 3 + k] = length > 1e-6 ? vertexNormal[vertex * 3 + k] / length : vertexNormal[a * 3 + k];
    }
    vertexKind[vertex] = vertexKind[a];
    vertexOnEdge.set(key, vertex);
    return vertex;
  };

  const addTriangle = (
    patch: number, a: number, b: number, c: number, va: number, vb: number, vc: number,
  ): void => {
    const i = triangleCount * 3;
    trianglePatch[triangleCount++] = patch;
    corners[i] = a;
    corners[i + 1] = b;
    corners[i + 2] = c;
    cornerVertex[i] = va;
    cornerVertex[i + 1] = vb;
    cornerVertex[i + 2] = vc;
  };

  const { indices } = surface;
  for (let i = 0; i < oldCorners.length; i += 3) {
    const s0 = distance[oldCorners[i]] < 0;
    const s1 = distance[oldCorners[i + 1]] < 0;
    const s2 = distance[oldCorners[i + 2]] < 0;
    if (s0 === s1 && s0 === s2) {
      addTriangle(
        patches[oldCorners[i]], oldCorners[i], oldCorners[i + 1], oldCorners[i + 2],
        indices[i], indices[i + 1], indices[i + 2],
      );
      continue;
    }
    const lone = s1 === s2 ? 0 : s0 === s2 ? 1 : 2;
    const ia = i + lone;
    const ib = i + ((lone + 1) % 3);
    const ic = i + ((lone + 2) % 3);
    const a = oldCorners[ia], b = oldCorners[ib], c = oldCorners[ic];
    const p = crossPoint(a, b);
    const q = crossPoint(a, c);
    const vp = crossVertex(ia, ib, p);
    const vq = crossVertex(ia, ic, q);
    addTriangle(patches[a], a, p, q, indices[ia], vp, vq);
    if (distanceBetween(points.rest, p, c) < distanceBetween(points.rest, q, b)) {
      addTriangle(patches[b], p, b, c, vp, indices[ib], indices[ic]);
      addTriangle(patches[b], p, c, q, vp, indices[ic], vq);
    } else {
      addTriangle(patches[b], p, b, q, vp, indices[ib], vq);
      addTriangle(patches[b], b, c, q, indices[ib], indices[ic], vq);
    }
    if (distance[a] >= 0) following[p - firstCutPoint] = q;
    else following[q - firstCutPoint] = p;
  }

  const clipped = {
    points, firstCutPoint, vertexNormal, vertexKind, triangleCount, corners, cornerVertex, trianglePatch,
  };
  mergeNearCut(clipped, following);

  const loops: number[][] = [];
  const loopPatches: { positive: number; negative: number }[] = [];
  const isDone = new Uint8Array(following.length);
  for (let start = 0; start < following.length; start++) {
    if (isDone[start] || following[start] < 0) continue;
    const loop: number[] = [];
    for (let i = start; !isDone[i]; i = following[i] - firstCutPoint) {
      isDone[i] = 1;
      loop.push(i + firstCutPoint);
    }
    loops.push(loop);
    loopPatches.push(borders[start]);
  }
  return { ...clipped, loops, loopPatches };
}

/**
 * Collapses short edges on and next to the cut line, so that cutting never leaves slivers behind.
 * Both sides still share the line here, so they stay equal. `following` links the cut points and is
 * updated; merged points get -1.
 */
function mergeNearCut(
  mesh: Omit<ClippedSurface, "loops" | "loopPatches">, following: number[],
): void {
  const { points, firstCutPoint, corners, cornerVertex, vertexNormal, triangleCount } = mesh;
  const { rest } = points;
  const isCutPoint = (p: number): boolean => p >= firstCutPoint;
  const preceding = new Int32Array(following.length);
  following.forEach((to, from) => (preceding[to - firstCutPoint] = from + firstCutPoint));

  const needsRing = new Uint8Array(points.count).fill(1, firstCutPoint);
  for (let i = 0; i < triangleCount * 3; i += 3) {
    if (isCutPoint(corners[i]) || isCutPoint(corners[i + 1]) || isCutPoint(corners[i + 2])) {
      needsRing[corners[i]] = needsRing[corners[i + 1]] = needsRing[corners[i + 2]] = 1;
    }
  }
  const rings: (number[] | undefined)[] = [];
  for (let i = 0; i < triangleCount * 3; i++) {
    const p = corners[i];
    if (needsRing[p]) (rings[p] ??= []).push((i - (i % 3)) / 3);
  }

  const isAlive = (t: number): boolean => corners[t * 3] >= 0;
  const cornerOf = (t: number, p: number): number =>
    corners[t * 3] === p ? t * 3 : corners[t * 3 + 1] === p ? t * 3 + 1 : corners[t * 3 + 2] === p ? t * 3 + 2 : -1;
  const neighboursOf = (p: number): Set<number> => {
    const found = new Set<number>();
    for (const t of rings[p]!) {
      if (!isAlive(t)) continue;
      for (let k = 0; k < 3; k++) if (corners[t * 3 + k] !== p) found.add(corners[t * 3 + k]);
    }
    return found;
  };

  /** Moves `from` onto `to` if the surface stays a manifold, keeps its creases and does not fold. */
  const collapse = (from: number, to: number): boolean => {
    const ring = rings[from];
    if (!ring || !rings[to]) return false;
    const around = neighboursOf(from);
    const aroundTarget = neighboursOf(to);
    let common = 0;
    for (const p of around) {
      if (aroundTarget.has(p)) common++;
      else if (!isCutPoint(from) && isCutPoint(p) && p !== to) return false;
    }
    if (common !== 2) return false;

    const vertexMap = new Map<number, number>();
    for (const t of ring) {
      if (!isAlive(t)) continue;
      const there = cornerOf(t, to);
      if (there >= 0) vertexMap.set(cornerVertex[cornerOf(t, from)], cornerVertex[there]);
    }
    for (const t of ring) {
      if (!isAlive(t) || cornerOf(t, to) >= 0) continue;
      const corner = cornerOf(t, from);
      const vertex = vertexMap.get(cornerVertex[corner]);
      if (vertex === undefined) return false;
      const k = corner % 3;
      const b = corners[t * 3 + ((k + 1) % 3)] * 3;
      const c = corners[t * 3 + ((k + 2) % 3)] * 3;
      const a = to * 3;
      const e1x = rest[b] - rest[a], e1y = rest[b + 1] - rest[a + 1], e1z = rest[b + 2] - rest[a + 2];
      const e2x = rest[c] - rest[a], e2y = rest[c + 1] - rest[a + 1], e2z = rest[c + 2] - rest[a + 2];
      const nx = e1y * e2z - e1z * e2y;
      const ny = e1z * e2x - e1x * e2z;
      const nz = e1x * e2y - e1y * e2x;
      const n = vertex * 3;
      const along = nx * vertexNormal[n] + ny * vertexNormal[n + 1] + nz * vertexNormal[n + 2];
      if (along < 0.5 * Math.sqrt(nx * nx + ny * ny + nz * nz)) return false;
      if (along < 1e-3 * SURFACE_SPACING * SURFACE_SPACING) return false;
    }
    for (const t of ring) {
      if (!isAlive(t)) continue;
      if (cornerOf(t, to) >= 0) {
        corners[t * 3] = -1;
        continue;
      }
      const corner = cornerOf(t, from);
      cornerVertex[corner] = vertexMap.get(cornerVertex[corner])!;
      corners[corner] = to;
      rings[to]!.push(t);
    }
    return true;
  };

  const collapseAlong = (from: number, to: number): boolean => {
    const before = preceding[from - firstCutPoint];
    const after = following[from - firstCutPoint];
    if (following[following[after - firstCutPoint] - firstCutPoint] === from) return false;
    if (!collapse(from, to)) return false;
    following[before - firstCutPoint] = after;
    preceding[after - firstCutPoint] = before;
    following[from - firstCutPoint] = -1;
    return true;
  };

  for (let i = 0; i < following.length; i++) {
    while (following[i] >= 0) {
      const p = i + firstCutPoint;
      const q = following[i];
      if (distanceBetween(rest, p, q) > MERGE_ALONG) break;
      if (!collapseAlong(q, p) && !collapseAlong(p, q)) break;
    }
  }
  for (let i = 0; i < following.length; i++) {
    if (following[i] < 0) continue;
    const p = i + firstCutPoint;
    for (const near of neighboursOf(p)) {
      if (!isCutPoint(near) && distanceBetween(rest, p, near) < MERGE_ACROSS) collapse(near, p);
    }
  }
}
