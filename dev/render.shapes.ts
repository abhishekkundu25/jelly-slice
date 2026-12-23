import earcut from "earcut";
import type { BodyShape, DeformedSurface, SurfaceMesh, Vec3 } from "../src/core/types";

export interface Mesh {
  rest: number[];
  normal: number[];
  kind: number[];
  index: number[];
}

/** Fluted pudding: profile points run from the base centre up to the top centre. */
export function pudding(around: number, along: number, flutes = 12, height = 1.35): Mesh {
  const point = (u: number, v: number): Vec3 => {
    const a = u * Math.PI * 2;
    const [r, y] = profile(v, height);
    const strength = 0.055 * smooth(0.33, 0.5, v) * (1 - smooth(0.66, 0.84, v));
    const radius = r * (1 + strength * (1.15 * Math.sqrt(Math.cos((a * flutes) / 2) ** 2 + 0.02) + 0.1) * 1.6 - strength);
    return [Math.cos(a) * radius, y, -Math.sin(a) * radius];
  };
  const mesh: Mesh = { rest: [], normal: [], kind: [], index: [] };
  for (let j = 0; j <= along; j++) {
    for (let i = 0; i < around; i++) {
      const u = i / around, v = j / along;
      mesh.rest.push(...point(u, v));
      const e = 1e-3;
      const vv = Math.min(Math.max(v, 2 * e), 1 - 2 * e);
      const du = sub(point(u + e, vv), point(u - e, vv));
      const dv = sub(point(u, vv + e), point(u, vv - e));
      mesh.normal.push(...unit(cross(du, dv)));
      mesh.kind.push(0);
      if (j === along) continue;
      const a = j * around + i, b = j * around + ((i + 1) % around);
      mesh.index.push(a, b, a + around, b, b + around, a + around);
    }
  }
  return mesh;
}

/** Straight-sided silhouette with every corner melted away by a moving average. */
function profile(v: number, height: number): [number, number] {
  const corners: [number, number][] = [[0, 0], [1.0, 0], [0.69, height], [0, height]];
  const at = (s: number): [number, number] => {
    const lengths = corners.slice(1).map((c, i) => Math.hypot(c[0] - corners[i]![0], c[1] - corners[i]![1]));
    let left = Math.min(Math.max(s, 0), 1) * lengths.reduce((a, b) => a + b, 0);
    for (let i = 0; i < lengths.length; i++) {
      if (left > lengths[i]! && i < lengths.length - 1) { left -= lengths[i]!; continue; }
      const t = left / lengths[i]!;
      return [corners[i]![0] + (corners[i + 1]![0] - corners[i]![0]) * t, corners[i]![1] + (corners[i + 1]![1] - corners[i]![1]) * t];
    }
    return corners[3]!;
  };
  const reach = Math.min(0.012 + 0.045 * smooth(0.36, 0.6, v), v, 1 - v);
  let r = 0, y = 0, total = 0;
  for (let i = -10; i <= 10; i++) {
    const w = 1 - (i / 11) ** 2;
    const p = at(v + (reach * i) / 10);
    r += w * p[0];
    y += w * p[1];
    total += w;
  }
  return [r / total, y / total];
}

export function ring(around: number, along: number): Mesh {
  const mesh: Mesh = { rest: [], normal: [], kind: [], index: [] };
  for (let j = 0; j < along; j++) {
    for (let i = 0; i < around; i++) {
      const a = (i / around) * Math.PI * 2, b = (j / along) * Math.PI * 2;
      const c = Math.cos(b), s = Math.sin(b);
      const rx = 0.36 * Math.sign(c) * Math.pow(Math.abs(c), 0.8), ry = 0.36 * Math.sign(s) * Math.pow(Math.abs(s), 0.8);
      mesh.rest.push(Math.cos(a) * (0.66 + rx), 0.36 + ry, -Math.sin(a) * (0.66 + rx));
      mesh.normal.push(...unit([Math.cos(a) * c, s, -Math.sin(a) * c]));
      mesh.kind.push(0);
      const p = j * around + i, q = j * around + ((i + 1) % around);
      const p2 = ((j + 1) % along) * around + i, q2 = ((j + 1) % along) * around + ((i + 1) % around);
      mesh.index.push(p, q, p2, q, q2, p2);
    }
  }
  return mesh;
}

export interface Plane {
  origin: Vec3;
  normal: Vec3;
  /** 0 for a knife cut, otherwise the relief of a tear. */
  roughness: number;
}

const relief = (p: Vec3, amount: number) =>
  amount * (Math.sin(p[0] * 7 + 1.3 * Math.sin(p[1] * 9)) + 0.6 * Math.sin(p[1] * 13 + p[2] * 8) + 0.5 * Math.sin(p[2] * 17 + 2 * p[0]));

/** Splits a mesh into the part above and below the plane and closes both with caps. */
export function split(mesh: Mesh, plane: Plane): [Mesh, Mesh] {
  const distance = (p: Vec3) => dot(sub(p, plane.origin), plane.normal) + relief(p, plane.roughness);
  return [clip(mesh, distance, plane, 1), clip(mesh, distance, plane, -1)];
}

function clip(mesh: Mesh, distance: (p: Vec3) => number, plane: Plane, side: 1 | -1): Mesh {
  const out: Mesh = { rest: [], normal: [], kind: [], index: [] };
  const at = (list: number[], i: number): Vec3 => [list[3 * i]!, list[3 * i + 1]!, list[3 * i + 2]!];
  const d = mesh.kind.map((_, i) => side * distance(at(mesh.rest, i)));
  const kept = new Map<number, number>();
  const crossing = new Map<string, number>();
  const keep = (i: number) => {
    let k = kept.get(i);
    if (k === undefined) {
      k = out.kind.length;
      out.rest.push(...at(mesh.rest, i));
      out.normal.push(...at(mesh.normal, i));
      out.kind.push(mesh.kind[i]!);
      kept.set(i, k);
    }
    return k;
  };
  const cross_ = (i: number, j: number) => {
    const key = i < j ? `${i},${j}` : `${j},${i}`;
    let k = crossing.get(key);
    if (k === undefined) {
      const [a, b] = i < j ? [i, j] : [j, i];
      const t = d[a]! / (d[a]! - d[b]!);
      k = out.kind.length;
      out.rest.push(...lerp(at(mesh.rest, a), at(mesh.rest, b), t));
      out.normal.push(...unit(lerp(at(mesh.normal, a), at(mesh.normal, b), t)));
      out.kind.push(mesh.kind[a]!);
      crossing.set(key, k);
    }
    return k;
  };
  const next = new Map<string, string>();
  const place = new Map<string, Vec3>();
  const name = (k: number) => {
    const p = at(out.rest, k);
    const id = p.map((x) => Math.round(x * 1e5)).join();
    place.set(id, p);
    return id;
  };
  for (let t = 0; t < mesh.index.length; t += 3) {
    const tri = [mesh.index[t]!, mesh.index[t + 1]!, mesh.index[t + 2]!];
    const inside = tri.map((i) => d[i]! >= 0);
    const count = inside.filter(Boolean).length;
    if (count === 0) continue;
    if (count === 3) {
      out.index.push(...tri.map(keep));
      continue;
    }
    const lone = inside.findIndex((x) => x === (count === 1));
    const [a, b, c] = [tri[lone]!, tri[(lone + 1) % 3]!, tri[(lone + 2) % 3]!];
    const ab = cross_(a, b), ac = cross_(a, c);
    if (count === 1) {
      out.index.push(keep(a), ab, ac);
      next.set(name(ac), name(ab));
    } else {
      out.index.push(ab, keep(b), keep(c), ab, keep(c), ac);
      next.set(name(ab), name(ac));
    }
  }
  for (const loop of loops(next)) addCap(out, loop.map((id) => place.get(id)!), plane, side);
  return out;
}

function loops(next: Map<string, string>): string[][] {
  const result: string[][] = [];
  while (next.size > 0) {
    const start = next.keys().next().value!;
    const loop: string[] = [];
    let at: string | undefined = start;
    while (at !== undefined && next.has(at)) {
      loop.push(at);
      const to: string = next.get(at)!;
      next.delete(at);
      at = to;
    }
    if (loop.length > 2) result.push(loop);
  }
  return result;
}

function addCap(out: Mesh, loop: Vec3[], plane: Plane, side: 1 | -1): void {
  const n = plane.normal;
  const u = unit(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n));
  const v = cross(n, u);
  const flat = loop.flatMap((p) => [dot(p, u), dot(p, v)]);
  let triangles = earcut(flat);
  const points = [...loop];
  const kind = plane.roughness > 0 ? 2 : 1;
  for (let round = 0; round < (kind === 2 ? 5 : 1); round++) {
    const middle = new Map<string, number>();
    const halve = (a: number, b: number) => {
      if (Math.hypot(...sub(points[a]!, points[b]!)) < 0.07) return -1;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let m = middle.get(key);
      if (m === undefined) {
        m = points.length;
        points.push(lerp(points[a]!, points[b]!, 0.5));
        middle.set(key, m);
      }
      return m;
    };
    const refined: number[] = [];
    for (let t = 0; t < triangles.length; t += 3) {
      const c = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
      const m = [halve(c[0]!, c[1]!), halve(c[1]!, c[2]!), halve(c[2]!, c[0]!)];
      const cuts = m.filter((x) => x >= 0).length;
      if (cuts === 0) refined.push(...c);
      else if (cuts === 3) refined.push(c[0]!, m[0]!, m[2]!, m[0]!, c[1]!, m[1]!, m[2]!, m[1]!, c[2]!, m[0]!, m[1]!, m[2]!);
      else {
        const ring = [c[0]!, m[0]!, c[1]!, m[1]!, c[2]!, m[2]!].filter((x) => x >= 0);
        const start = ring.findIndex((x) => m.includes(x));
        for (let i = 1; i + 1 < ring.length; i++) refined.push(ring[start]!, ring[(start + i) % ring.length]!, ring[(start + i + 1) % ring.length]!);
      }
    }
    triangles = refined;
  }
  const base = out.kind.length;
  for (const p of points) {
    let q = p;
    for (let i = 0; i < 6 && plane.roughness > 0; i++) {
      const off = dot(sub(q, plane.origin), n) + relief(q, plane.roughness);
      q = [q[0] - n[0] * off * 0.7, q[1] - n[1] * off * 0.7, q[2] - n[2] * off * 0.7];
    }
    out.rest.push(...q);
    const e = 0.004;
    const slope = (axis: Vec3) => (relief(add(q, axis, e), plane.roughness) - relief(add(q, axis, -e), plane.roughness)) / (2 * e);
    const g = unit(add(add(n, u, slope(u)), v, slope(v)));
    out.normal.push(-side * g[0], -side * g[1], -side * g[2]);
    out.kind.push(kind);
  }
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
    const facing = dot(cross(sub(points[b]!, points[a]!), sub(points[c]!, points[a]!)), n) * -side;
    out.index.push(base + a, base + (facing > 0 ? b : c), base + (facing > 0 ? c : b));
  }
}

export interface StandIn {
  shape: BodyShape;
  surface: DeformedSurface;
}

export function toBody(mesh: Mesh): StandIn {
  const used = new Map<number, number>();
  for (const i of mesh.index) if (!used.has(i)) used.set(i, used.size);
  const surface: SurfaceMesh = {
    rest: new Float32Array(used.size * 3), restNormal: new Float32Array(used.size * 3),
    kind: new Uint8Array(used.size), indices: Uint32Array.from(mesh.index, (i) => used.get(i)!),
  };
  for (const [from, to] of used) {
    for (let c = 0; c < 3; c++) {
      surface.rest[3 * to + c] = mesh.rest[3 * from + c]!;
      surface.restNormal[3 * to + c] = mesh.normal[3 * from + c]!;
    }
    surface.kind[to] = mesh.kind[from]!;
  }
  return {
    shape: {
      surface,
      lattice: { cellSize: 1, nodeRest: new Float32Array(), cells: new Uint32Array(), fill: new Float32Array() },
      embedding: { cell: new Uint32Array(), uvw: new Float32Array() },
      volume: 1,
    },
    surface: { position: surface.rest.slice(), normal: surface.restNormal.slice() },
  };
}

/** Applies a warp to the rest surface and turns normals with its numeric Jacobian. */
export function deform({ shape, surface }: StandIn, warp: (p: Vec3) => Vec3): void {
  const { rest, restNormal } = shape.surface;
  const e = 1e-3;
  for (let i = 0; i < rest.length; i += 3) {
    const p: Vec3 = [rest[i]!, rest[i + 1]!, rest[i + 2]!];
    const n: Vec3 = [restNormal[i]!, restNormal[i + 1]!, restNormal[i + 2]!];
    const q = warp(p);
    surface.position.set(q, i);
    const x = sub(warp([p[0] + e, p[1], p[2]]), q), y = sub(warp([p[0], p[1] + e, p[2]]), q), z = sub(warp([p[0], p[1], p[2] + e]), q);
    const yz = cross(y, z), zx = cross(z, x), xy = cross(x, y);
    surface.normal.set(unit([
      yz[0] * n[0] + zx[0] * n[1] + xy[0] * n[2],
      yz[1] * n[0] + zx[1] * n[1] + xy[1] * n[2],
      yz[2] * n[0] + zx[2] * n[1] + xy[2] * n[2]]), i);
  }
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
