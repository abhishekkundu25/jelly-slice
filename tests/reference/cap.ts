import type { ClippedSurface } from "./clip.ts";
import type { Fracture } from "./fracture.ts";
import { SURFACE_SPACING } from "./mould.ts";
import { distanceBetween, placePoint, reservePoints } from "./points.ts";
import type { PointSet, Source } from "./points.ts";
import { interiorPoints, triangulateRegion } from "./triangulate.ts";

/** One connected face of the cut. */
export interface Cap {
  /** Loops of the clipped surface that bound it. */
  readonly loops: readonly number[];
  /** Point triples, counter-clockwise seen from the positive side. */
  readonly triangles: Uint32Array;
}

type Vector = readonly [number, number, number];

interface Projection {
  readonly u: Vector;
  readonly v: Vector;
  readonly origin: Vector;
}

const dot = (a: Vector, b: Vector): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Closes the cut line with faces on the fracture surface. Loops are normally laid out flat in world
 * space. Where the deformation folds them over themselves, the rest pose is tried instead.
 * Returns null when neither gives a clean face. Adds the interior points to the clipped surface.
 */
export function capLoops(source: Source, clipped: ClippedSurface, fracture: Fracture): Cap[] | null {
  const solver = createSolver(source, fracture);
  return (
    capInWorld(source, clipped, fracture, solver) ?? capInRest(source, clipped, solver)
  );
}

function project(coordinates: Float64Array, loop: readonly number[], onto: Projection): Float64Array {
  const xy = new Float64Array(loop.length * 2);
  loop.forEach((p, i) => {
    const x = coordinates[p * 3] - onto.origin[0];
    const y = coordinates[p * 3 + 1] - onto.origin[1];
    const z = coordinates[p * 3 + 2] - onto.origin[2];
    xy[i * 2] = x * onto.u[0] + y * onto.u[1] + z * onto.u[2];
    xy[i * 2 + 1] = x * onto.v[0] + y * onto.v[1] + z * onto.v[2];
  });
  return xy;
}

function signedArea(xy: Float64Array): number {
  let sum = 0;
  for (let i = 0, j = xy.length - 2; i < xy.length; j = i, i += 2) sum += xy[j] * xy[i + 1] - xy[i] * xy[j + 1];
  return sum / 2;
}

function contains(polygon: Float64Array, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 2; i < polygon.length; j = i, i += 2) {
    const yi = polygon[i + 1];
    const yj = polygon[j + 1];
    if (yi > y !== yj > y && x < polygon[i] + ((y - yi) / (yj - yi)) * (polygon[j] - polygon[i])) inside = !inside;
  }
  return inside;
}

function capInWorld(
  source: Source, clipped: ClippedSurface, fracture: Fracture, solver: Solver,
): Cap[] | null {
  const { loops, points } = clipped;
  const plane: Projection = { u: fracture.tangentU, v: fracture.tangentV, origin: fracture.origin };
  const outlines = loops.map((loop) => project(points.world, loop, plane));
  const areas = outlines.map(signedArea);
  const outer = loops.flatMap((_, i) => (areas[i] > 0 ? [i] : []));
  const regions = assignHoles(loops.length, outer, areas, (hole, around) =>
    contains(outlines[around], outlines[hole][0], outlines[hole][1]),
  );
  if (!regions) return null;
  const { u, v, origin } = plane;
  return buildCaps(source, clipped, regions, (region) => ({
    outlines: region.map((l) => outlines[l]),
    spacing: SURFACE_SPACING * stretchAlong(points, region.map((l) => loops[l])),
    solve: (x, y, rest) => {
      const h = fracture.height(x, y);
      const n = fracture.normal;
      return solver.reach(
        rest,
        origin[0] + x * u[0] + y * v[0] + h * n[0],
        origin[1] + x * u[1] + y * v[1] + h * n[1],
        origin[2] + x * u[2] + y * v[2] + h * n[2],
      );
    },
  }));
}

function capInRest(source: Source, clipped: ClippedSurface, solver: Solver): Cap[] | null {
  const { loops, points } = clipped;
  const facing = loops.map((loop) => areaVector(points.rest, loop));
  const areas = loops.map((loop, l) => {
    let towards = 0;
    for (const p of loop) towards += dot(facing[l], solver.restGradient(points, p));
    return Math.sign(towards) * Math.hypot(...facing[l]);
  });
  const outer = loops.flatMap((_, i) => (areas[i] > 0 ? [i] : []));
  const projections = facing.map((normal, l): Projection => {
    const length = Math.hypot(...normal) || 1;
    const n: Vector = [normal[0] / length, normal[1] / length, normal[2] / length];
    const helper: Vector = Math.abs(n[0]) < 0.6 ? [1, 0, 0] : [0, 1, 0];
    const u = unit(cross(helper, n));
    const p = loops[l][0] * 3;
    return { u, v: cross(n, u), origin: [points.rest[p], points.rest[p + 1], points.rest[p + 2]] };
  });
  const outlines = loops.map((loop, l) => project(points.rest, loop, projections[l]));
  const regions = assignHoles(loops.length, outer, areas, (hole, around) => {
    const [x, y] = project(points.rest, loops[hole].slice(0, 1), projections[around]);
    return contains(outlines[around], x, y);
  });
  if (!regions) return null;
  return buildCaps(source, clipped, regions, (region) => {
    const { u, v, origin } = projections[region[0]];
    const n = cross(u, v);
    return {
      outlines: region.map((l) => project(points.rest, loops[l], projections[region[0]])),
      spacing: SURFACE_SPACING,
      solve: (x, y, rest) => {
        const w = dot([rest[0] - origin[0], rest[1] - origin[1], rest[2] - origin[2]], n);
        for (let k = 0; k < 3; k++) rest[k] = origin[k] + x * u[k] + y * v[k] + w * n[k];
        return solver.slide(rest, n);
      },
    };
  });
}

/** Groups each outer loop with its holes, outer loop first. Null if a hole lies in no outer loop. */
function assignHoles(
  count: number, outer: readonly number[], areas: readonly number[],
  isInside: (hole: number, around: number) => boolean,
): number[][] | null {
  const regions = new Map(outer.map((l) => [l, [l]]));
  for (let hole = 0; hole < count; hole++) {
    if (regions.has(hole)) continue;
    let best = -1;
    for (const around of outer) {
      if (areas[around] < -areas[hole] || !isInside(hole, around)) continue;
      if (best < 0 || areas[around] < areas[best]) best = around;
    }
    if (best < 0) return null;
    regions.get(best)!.push(hole);
  }
  return [...regions.values()];
}

interface Layout {
  readonly outlines: readonly Float64Array[];
  readonly spacing: number;
  /** Refines a nearby rest position into the one that belongs at (x, y) on the cut. */
  readonly solve: (x: number, y: number, rest: Float64Array) => boolean;
}

function buildCaps(
  source: Source, clipped: ClippedSurface, regions: readonly number[][],
  layoutOf: (region: readonly number[]) => Layout,
): Cap[] | null {
  const { points, loops } = clipped;
  const before = points.count;
  const caps: Cap[] = [];
  for (const region of regions) {
    const layout = layoutOf(region);
    const sizes = region.map((l) => loops[l].length);
    const boundary = layout.outlines.flatMap((outline) => [...outline]);
    const interior = interiorPoints(boundary, sizes, layout.spacing);
    const xy = Float64Array.from([...boundary, ...interior]);
    const local = triangulateRegion(xy, sizes);
    if (!local) {
      points.count = before;
      return null;
    }
    const ids = region.flatMap((l) => loops[l]);
    const boundaryCount = ids.length;
    reservePoints(points, interior.length / 2);
    for (let i = 0; i < interior.length / 2; i++) ids.push(points.count++);
    liftInterior(source, points, ids, boundaryCount, xy, local, layout);
    caps.push({ loops: region, triangles: local.map((i) => ids[i]) });
  }
  return caps;
}

function liftInterior(
  source: Source, points: PointSet, ids: readonly number[], boundaryCount: number,
  xy: Float64Array, triangles: Uint32Array, layout: Layout,
): void {
  const count = ids.length;
  const starts = new Int32Array(count + 1);
  for (const i of triangles) starts[i + 1]++;
  for (let i = 0; i < count; i++) starts[i + 1] += starts[i];
  const cursor = starts.slice();
  const neighbours = new Int32Array(triangles.length);
  for (let i = 0; i < triangles.length; i++) {
    neighbours[cursor[triangles[i]]++] = triangles[i % 3 === 2 ? i - 2 : i + 1];
  }

  const isSeen = new Uint8Array(count);
  const isLost = new Uint8Array(count);
  const queue: number[] = [];
  for (let i = 0; i < boundaryCount; i++) {
    isSeen[i] = 1;
    queue.push(i);
  }
  const rest = new Float64Array(3);
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    const from = ids[i] * 3;
    for (let n = starts[i]; n < starts[i + 1]; n++) {
      const j = neighbours[n];
      if (isSeen[j]) continue;
      isSeen[j] = 1;
      queue.push(j);
      for (let k = 0; k < 3; k++) rest[k] = points.rest[from + k];
      if (!layout.solve(xy[j * 2], xy[j * 2 + 1], rest)) {
        isLost[j] = 1;
        for (let k = 0; k < 3; k++) rest[k] = points.rest[from + k];
      }
      placePoint(source, points, ids[j], rest[0], rest[1], rest[2], points.cell[ids[i]]);
    }
  }

  const average = (i: number): number => {
    rest.fill(0);
    const degree = starts[i + 1] - starts[i];
    for (let n = starts[i]; n < starts[i + 1]; n++) {
      for (let k = 0; k < 3; k++) rest[k] += points.rest[ids[neighbours[n]] * 3 + k] / degree;
    }
    let reach = 0;
    for (let n = starts[i]; n < starts[i + 1]; n++) reach += distanceBetween(points.rest, ids[i], ids[neighbours[n]]) / degree;
    return reach;
  };
  let lostCount = 0;
  for (let i = boundaryCount; i < count; i++) {
    const reach = average(i);
    const p = ids[i] * 3;
    const off = Math.hypot(points.rest[p] - rest[0], points.rest[p + 1] - rest[1], points.rest[p + 2] - rest[2]);
    if (off > 0.7 * reach) isLost[i] = 1;
    lostCount += isLost[i];
  }
  for (let pass = 0; pass < 40 && lostCount > 0; pass++) {
    for (let i = boundaryCount; i < count; i++) {
      if (!isLost[i]) continue;
      average(i);
      placePoint(source, points, ids[i], rest[0], rest[1], rest[2], points.cell[ids[i]]);
    }
  }
}

function stretchAlong(points: PointSet, loops: readonly (readonly number[])[]): number {
  let world = 0;
  let rest = 0;
  for (const loop of loops) {
    loop.forEach((p, i) => {
      const q = loop[(i + 1) % loop.length];
      world += distanceBetween(points.world, p, q);
      rest += distanceBetween(points.rest, p, q);
    });
  }
  return Math.min(6, Math.max(0.15, world / rest));
}

function areaVector(coordinates: Float64Array, loop: readonly number[]): Vector {
  let x = 0, y = 0, z = 0;
  loop.forEach((p, i) => {
    const a = p * 3;
    const b = loop[(i + 1) % loop.length] * 3;
    x += (coordinates[a + 1] * coordinates[b + 2] - coordinates[a + 2] * coordinates[b + 1]) / 2;
    y += (coordinates[a + 2] * coordinates[b] - coordinates[a] * coordinates[b + 2]) / 2;
    z += (coordinates[a] * coordinates[b + 1] - coordinates[a + 1] * coordinates[b]) / 2;
  });
  return [x, y, z];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(a: Vector): Vector {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
}

interface Solver {
  /** Finds the rest position that is now at a world position. */
  reach(rest: Float64Array, x: number, y: number, z: number): boolean;
  /** Moves a rest position along a direction until it lies on the fracture. */
  slide(rest: Float64Array, direction: Vector): boolean;
  /** Rest direction in which the distance to the fracture plane grows. */
  restGradient(points: PointSet, p: number): Vector;
}

function createSolver(source: Source, fracture: Fracture): Solver {
  const probe: PointSet = {
    count: 1, rest: new Float64Array(3), world: new Float64Array(3), cell: new Int32Array(1), uvw: new Float64Array(3),
  };
  const { cells, cellSize } = source.state.shape.lattice;
  const { position } = source.state;
  /** Columns are the world derivatives along rest x, y and z. */
  const jacobian = new Float64Array(9);

  const computeJacobian = (points: PointSet, p: number): void => {
    jacobian.fill(0);
    const c = points.cell[p] * 8;
    const u = points.uvw[p * 3], v = points.uvw[p * 3 + 1], w = points.uvw[p * 3 + 2];
    for (let corner = 0; corner < 8; corner++) {
      const fu = corner & 1 ? u : 1 - u;
      const fv = corner & 2 ? v : 1 - v;
      const fw = corner & 4 ? w : 1 - w;
      const du = ((corner & 1 ? 1 : -1) * fv * fw) / cellSize;
      const dv = ((corner & 2 ? 1 : -1) * fu * fw) / cellSize;
      const dw = ((corner & 4 ? 1 : -1) * fu * fv) / cellSize;
      const n = cells[c + corner] * 3;
      for (let k = 0; k < 3; k++) {
        jacobian[k] += du * position[n + k];
        jacobian[3 + k] += dv * position[n + k];
        jacobian[6 + k] += dw * position[n + k];
      }
    }
  };
  const moveProbe = (rest: Float64Array): void =>
    placePoint(source, probe, 0, rest[0], rest[1], rest[2], probe.cell[0]);
  const isInBody = (): boolean =>
    Math.max(...probe.uvw.map((value) => Math.max(-value, value - 1))) < 0.35;

  return {
    reach(rest, x, y, z) {
      for (let step = 0; step < 16; step++) {
        moveProbe(rest);
        const ex = x - probe.world[0];
        const ey = y - probe.world[1];
        const ez = z - probe.world[2];
        if (ex * ex + ey * ey + ez * ez < 1e-11) return isInBody();
        computeJacobian(probe, 0);
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = jacobian;
        const px = by * cz - bz * cy, py = bz * cx - bx * cz, pz = bx * cy - by * cx;
        const determinant = ax * px + ay * py + az * pz;
        if (!(Math.abs(determinant) > 1e-5)) return false;
        let dx = (ex * px + ey * py + ez * pz) / determinant;
        let dy = (ex * (cy * az - cz * ay) + ey * (cz * ax - cx * az) + ez * (cx * ay - cy * ax)) / determinant;
        let dz = (ex * (ay * bz - az * by) + ey * (az * bx - ax * bz) + ez * (ax * by - ay * bx)) / determinant;
        const length = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const limit = Math.min(1, (0.8 * cellSize) / length) * (step > 7 ? 0.5 : 1);
        rest[0] += dx * limit;
        rest[1] += dy * limit;
        rest[2] += dz * limit;
      }
      return false;
    },
    slide(rest, direction) {
      const { origin, normal, tangentU, tangentV } = fracture;
      for (let step = 0; step < 16; step++) {
        moveProbe(rest);
        const offset: Vector = [
          probe.world[0] - origin[0], probe.world[1] - origin[1], probe.world[2] - origin[2],
        ];
        const distance = dot(offset, normal) - fracture.height(dot(offset, tangentU), dot(offset, tangentV));
        if (Math.abs(distance) < 3e-6) return isInBody();
        const slope = dot(this.restGradient(probe, 0), direction);
        if (Math.abs(slope) < 1e-3) return false;
        const limit = 0.8 * cellSize;
        const move = Math.min(limit, Math.max(-limit, -distance / slope)) * (step > 7 ? 0.5 : 1);
        for (let k = 0; k < 3; k++) rest[k] += move * direction[k];
      }
      return false;
    },
    restGradient(points, p) {
      computeJacobian(points, p);
      const [x, y, z] = fracture.normal;
      const along = (column: number): number =>
        jacobian[column] * x + jacobian[column + 1] * y + jacobian[column + 2] * z;
      return [along(0), along(3), along(6)];
    },
  };
}
