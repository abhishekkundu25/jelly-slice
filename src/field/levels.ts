import type { SurfaceMesh } from "../core/types.ts";

/** The same surface with fewer and fewer triangles. */
export interface Levels {
  /** The original vertex behind each vertex. The first ones of them suffice for the coarser levels. */
  readonly order: Uint32Array;
  /** Triangles of each level, from the finest to the coarsest, as places in `order`. */
  readonly indices: readonly Uint32Array[];
}

/** How much a collapse counts that joins vertices with different normals, because that spoils the highlights. */
const BEND = 0.02;
/** Keeps triangles on flat faces from getting long and thin. */
const LENGTH = 1e-5;

/**
 * Removes vertices by moving them onto a neighbour, those first whose loss changes the surface least
 * (Garland and Heckbert 1997). The remaining ones stay where they are, so all levels share their vertices.
 */
export function createLevels({ rest, restNormal, indices }: SurfaceMesh, triangleCounts: readonly number[]): Levels {
  const count = rest.length / 3;
  const corners = indices.slice();
  const around: number[][] = Array.from({ length: count }, () => []);
  corners.forEach((v, i) => around[v].push(Math.floor(i / 3)));
  const quadrics = quadricsOf(rest, corners);

  /** Where a vertex would go, and a number that changes whenever that has to be found again. */
  const target = new Int32Array(count).fill(-1), stamp = new Uint32Array(count);
  const heap = createHeap();
  const isGone = (t: number) => corners[3 * t] === corners[3 * t + 1];

  const flips = (from: number, to: number) => around[from].some((t) => {
    const at = corners.subarray(3 * t, 3 * t + 3);
    if (at.includes(to)) return false;
    const before = normalOf(rest, at[0], at[1], at[2]);
    const after = normalOf(rest, at[0] === from ? to : at[0], at[1] === from ? to : at[1], at[2] === from ? to : at[2]);
    return dot(before, after) < 0.2 * Math.hypot(...before) * Math.hypot(...after);
  });

  const neighbours = (v: number) => {
    const out = new Set<number>();
    for (const t of around[v]) for (let k = 0; k < 3; k++) out.add(corners[3 * t + k]);
    out.delete(v);
    return out;
  };

  const plan = (v: number) => {
    const options = Array.from(neighbours(v), (to) => ({ to, cost: costOf(v, to) })).sort((a, b) => a.cost - b.cost);
    const best = options.find(({ to }) => !flips(v, to));
    stamp[v]++;
    target[v] = best ? best.to : -1;
    if (best) heap.push(best.cost, v, stamp[v]);
  };

  const costOf = (from: number, to: number) => {
    let square = 0, bend = 1;
    for (let k = 0; k < 3; k++) {
      square += (rest[3 * from + k] - rest[3 * to + k]) ** 2;
      bend -= restNormal[3 * from + k] * restNormal[3 * to + k];
    }
    return errorAt(quadrics, from, rest, to) + errorAt(quadrics, to, rest, to) + square * (LENGTH + BEND * bend);
  };

  for (let v = 0; v < count; v++) plan(v);
  const removed: number[] = [];
  const levels: Uint32Array[] = [];
  let left = corners.length / 3;
  for (const wanted of triangleCounts) {
    while (left > wanted) {
      const next = heap.pop();
      if (!next) break;
      const { v, mark } = next;
      if (mark !== stamp[v]) continue;
      const to = target[v];
      stamp[v]++;
      for (const t of around[v]) {
        if (corners.subarray(3 * t, 3 * t + 3).includes(to)) {
          corners.fill(0, 3 * t, 3 * t + 3);
          left--;
        } else {
          for (let k = 0; k < 3; k++) if (corners[3 * t + k] === v) corners[3 * t + k] = to;
          around[to].push(t);
        }
      }
      around[v] = [];
      for (let k = 0; k < 10; k++) quadrics[10 * to + k] += quadrics[10 * v + k];
      removed.push(v);
      const touched = neighbours(to);
      for (const n of [to, ...touched]) around[n] = around[n].filter((t) => !isGone(t));
      for (const n of [to, ...touched]) plan(n);
    }
    levels.push(corners.filter((_, i) => !isGone(Math.floor(i / 3))));
  }

  const isRemoved = new Uint8Array(count);
  for (const v of removed) isRemoved[v] = 1;
  const order = Uint32Array.from([...Array.from(isRemoved.keys()).filter((v) => !isRemoved[v]), ...removed.reverse()]);
  const place = new Uint32Array(count);
  order.forEach((v, i) => (place[v] = i));
  return { order, indices: levels.map((level) => level.map((v) => place[v])) };
}

type Triple = [number, number, number];
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Twice as long as the area of the triangle. */
function normalOf(p: Float32Array, a: number, b: number, c: number): Triple {
  const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
  const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** For each vertex the sum of the squared distances to the planes of its triangles, as ten coefficients. */
function quadricsOf(rest: Float32Array, corners: Uint32Array): Float64Array {
  const out = new Float64Array((10 * rest.length) / 3);
  for (let i = 0; i < corners.length; i += 3) {
    const n = normalOf(rest, corners[i], corners[i + 1], corners[i + 2]);
    const length = Math.hypot(...n);
    if (length === 0) continue;
    const [x, y, z] = n.map((c) => c / length);
    const o = 3 * corners[i], w = -(x * rest[o] + y * rest[o + 1] + z * rest[o + 2]), area = length / 2;
    const plane = [x * x, x * y, x * z, x * w, y * y, y * z, y * w, z * z, z * w, w * w];
    for (let k = 0; k < 3; k++) for (let c = 0; c < 10; c++) out[10 * corners[i + k] + c] += area * plane[c];
  }
  return out;
}

function errorAt(q: Float64Array, quadric: number, p: Float32Array, vertex: number): number {
  const o = 10 * quadric, x = p[3 * vertex], y = p[3 * vertex + 1], z = p[3 * vertex + 2];
  return x * (q[o] * x + 2 * (q[o + 1] * y + q[o + 2] * z + q[o + 3])) + y * (q[o + 4] * y + 2 * (q[o + 5] * z + q[o + 6]))
    + z * (q[o + 7] * z + 2 * q[o + 8]) + q[o + 9];
}

/** A queue that gives the cheapest entry first. */
function createHeap() {
  const entries: { cost: number; v: number; mark: number }[] = [];
  return {
    push(cost: number, v: number, mark: number) {
      let i = entries.length;
      const entry = { cost, v, mark };
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (entries[parent].cost <= cost) break;
        entries[i] = entries[parent];
        i = parent;
      }
      entries[i] = entry;
    },
    pop() {
      const first = entries[0], last = entries.pop();
      if (!last || entries.length === 0) return first;
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= entries.length) break;
        if (child + 1 < entries.length && entries[child + 1].cost < entries[child].cost) child++;
        if (entries[child].cost >= last.cost) break;
        entries[i] = entries[child];
        i = child;
      }
      entries[i] = last;
      return first;
    },
  };
}
