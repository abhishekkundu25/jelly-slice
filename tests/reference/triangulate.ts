/**
 * Coordinates snap to integers this fine across the input, so that orientation tests are exact in
 * doubles even against the enclosing triangle.
 */
const RESOLUTION = 2 ** 22;
/** Beyond this the body has been torn to absurd size and only the outline is worth meshing. */
const MAX_GRID = 2e6;

const next = (e: number): number => (e % 3 === 2 ? e - 2 : e + 1);
const previous = (e: number): number => (e % 3 === 0 ? e + 2 : e - 1);

/**
 * Constrained Delaunay triangulation of a region with holes.
 *
 * `xy` holds the loop vertices followed by free interior points. `loops` gives the length of each
 * loop; the region lies to the left of every loop. Returns counter-clockwise triangles that use
 * every loop edge exactly once, or null when loops touch or cross.
 */
export function triangulateRegion(xy: ArrayLike<number>, loops: readonly number[]): Uint32Array | null {
  const count = xy.length / 2;
  let lowX = Infinity, lowY = Infinity, highX = -Infinity, highY = -Infinity;
  for (let i = 0; i < count; i++) {
    lowX = Math.min(lowX, xy[i * 2]);
    highX = Math.max(highX, xy[i * 2]);
    lowY = Math.min(lowY, xy[i * 2 + 1]);
    highY = Math.max(highY, xy[i * 2 + 1]);
  }
  const extent = Math.max(highX - lowX, highY - lowY);
  if (!(extent > 0) || extent === Infinity) return null;
  const scale = RESOLUTION / extent;
  const px = new Float64Array(count + 3);
  const py = new Float64Array(count + 3);
  for (let i = 0; i < count; i++) {
    px[i] = Math.round((xy[i * 2] - lowX) * scale);
    py[i] = Math.round((xy[i * 2 + 1] - lowY) * scale);
  }
  px.set([-3 * RESOLUTION, 4 * RESOLUTION, RESOLUTION / 2], count);
  py.set([-3 * RESOLUTION, -3 * RESOLUTION, 4 * RESOLUTION], count);

  const capacity = 3 * (2 * count + 1);
  const origin = new Int32Array(capacity);
  const twin = new Int32Array(capacity).fill(-1);
  const fixed = new Uint8Array(capacity);
  const outgoing = new Int32Array(count + 3).fill(-1);
  let used = 3;
  for (let i = 0; i < 3; i++) {
    origin[i] = count + i;
    outgoing[count + i] = i;
  }

  const orient = (a: number, b: number, c: number): number =>
    (px[b] - px[a]) * (py[c] - py[a]) - (py[b] - py[a]) * (px[c] - px[a]);

  const isInCircle = (a: number, b: number, c: number, d: number): boolean => {
    const ax = px[a] - px[d], ay = py[a] - py[d];
    const bx = px[b] - px[d], by = py[b] - py[d];
    const cx = px[c] - px[d], cy = py[c] - py[d];
    const a2 = ax * ax + ay * ay;
    const b2 = bx * bx + by * by;
    const c2 = cx * cx + cy * cy;
    const ab = ax * by - ay * bx;
    const bc = bx * cy - by * cx;
    const ca = cx * ay - cy * ax;
    const size = a2 * Math.abs(bc) + b2 * Math.abs(ca) + c2 * Math.abs(ab);
    return a2 * bc + b2 * ca + c2 * ab > 1e-9 * size;
  };

  const link = (e: number, t: number): void => {
    twin[e] = t;
    if (t >= 0) twin[t] = e;
  };

  const flip = (e: number): void => {
    const t = twin[e];
    const e2 = previous(e);
    const t2 = previous(t);
    const a = origin[e], b = origin[t], c = origin[e2], d = origin[t2];
    const outerE = twin[t2], outerT = twin[e2];
    const fixedE = fixed[t2], fixedT = fixed[e2];
    origin[e] = d;
    origin[t] = c;
    link(e, outerE);
    link(t, outerT);
    link(e2, t2);
    fixed[e] = fixedE;
    fixed[t] = fixedT;
    fixed[e2] = fixed[t2] = 0;
    outgoing[a] = next(t);
    outgoing[b] = next(e);
    outgoing[c] = e2;
    outgoing[d] = t2;
  };

  const isConvex = (e: number): boolean => {
    const t = twin[e];
    const a = origin[e], b = origin[t], c = origin[previous(e)], d = origin[previous(t)];
    return orient(d, b, c) > 0 && orient(c, a, d) > 0;
  };

  const stack: number[] = [];
  const legalise = (): void => {
    let budget = 40 * capacity;
    while (stack.length > 0 && budget-- > 0) {
      const e = stack.pop()!;
      const t = twin[e];
      if (t < 0 || fixed[e]) continue;
      if (!isInCircle(origin[e], origin[next(e)], origin[previous(e)], origin[previous(t)])) continue;
      if (!isConvex(e)) continue;
      flip(e);
      stack.push(e, next(e), t, next(t));
    }
    stack.length = 0;
  };

  let start = 0;
  /** Returns the triangle that holds p, as its edge through p if there is one, else its first edge. */
  const locate = (p: number): number => {
    let t = start;
    for (let step = 0; step < used + 16; step++) {
      let exit = -1;
      let on = -1;
      for (let k = 0; k < 3; k++) {
        const e = t + ((k + step) % 3);
        const side = orient(origin[e], origin[next(e)], p);
        if (side < 0) {
          exit = e;
          break;
        }
        if (side === 0) on = e;
      }
      if (exit < 0) return on < 0 ? t : on;
      if (twin[exit] < 0) return -1;
      const across = twin[exit];
      t = across - (across % 3);
    }
    return -1;
  };

  const setTriangle = (t: number, a: number, b: number, c: number): void => {
    origin[t] = a;
    origin[t + 1] = b;
    origin[t + 2] = c;
    fixed[t] = fixed[t + 1] = fixed[t + 2] = 0;
    outgoing[a] = t;
    outgoing[b] = t + 1;
    outgoing[c] = t + 2;
  };

  const insert = (p: number): boolean => {
    const e = locate(p);
    if (e < 0) return false;
    const t = e - (e % 3);
    const onEdge = orient(origin[e], origin[next(e)], p) === 0;
    for (let k = 0; k < 3; k++) {
      if (px[origin[t + k]] === px[p] && py[origin[t + k]] === py[p]) return false;
    }
    const a = origin[e], b = origin[next(e)], c = origin[previous(e)];
    const bc = twin[next(e)], ca = twin[previous(e)];
    if (!onEdge) {
      const ab = twin[e];
      const u = used;
      const v = used + 3;
      used += 6;
      setTriangle(t, a, b, p);
      setTriangle(u, b, c, p);
      setTriangle(v, c, a, p);
      link(t, ab);
      link(u, bc);
      link(v, ca);
      link(t + 1, u + 2);
      link(u + 1, v + 2);
      link(v + 1, t + 2);
      stack.push(t, u, v);
    } else {
      const f = twin[e];
      if (f < 0) return false;
      const s = f - (f % 3);
      const d = origin[previous(f)];
      const ad = twin[next(f)], db = twin[previous(f)];
      const u = used;
      const v = used + 3;
      used += 6;
      setTriangle(t, c, a, p);
      setTriangle(u, b, c, p);
      setTriangle(s, d, b, p);
      setTriangle(v, a, d, p);
      link(t, ca);
      link(u, bc);
      link(s, db);
      link(v, ad);
      link(t + 1, v + 2);
      link(v + 1, s + 2);
      link(s + 1, u + 2);
      link(u + 1, t + 2);
      stack.push(t, u, s, v);
    }
    start = t;
    legalise();
    return true;
  };

  const findEdge = (a: number, b: number): number => {
    const first = outgoing[a];
    let e = first;
    do {
      if (origin[next(e)] === b) return e;
      e = twin[previous(e)];
    } while (e >= 0 && e !== first);
    return -1;
  };

  const crossingEdges: number[] = [];
  /** Collects the edges between a and b as vertex pairs. False if a vertex or a fixed edge is hit. */
  const collectCrossings = (a: number, b: number): boolean => {
    crossingEdges.length = 0;
    const first = outgoing[a];
    let e = first;
    let hit = -1;
    do {
      const p = origin[next(e)];
      const q = origin[previous(e)];
      if (orient(a, b, p) < 0 && orient(a, b, q) > 0) {
        hit = next(e);
        break;
      }
      e = twin[previous(e)];
    } while (e >= 0 && e !== first);
    while (hit >= 0) {
      if (fixed[hit] || twin[hit] < 0) return false;
      crossingEdges.push(origin[hit], origin[next(hit)]);
      const t = twin[hit];
      const apex = origin[previous(t)];
      if (apex === b) return true;
      const side = orient(a, b, apex);
      if (side === 0) return false;
      hit = side > 0 ? next(t) : previous(t);
    }
    return false;
  };

  const enforce = (a: number, b: number): boolean => {
    let edge = findEdge(a, b);
    if (edge < 0) {
      if (!collectCrossings(a, b)) return false;
      let budget = 50 * crossingEdges.length + 200;
      for (let head = 0; head < crossingEdges.length; head += 2) {
        if (budget-- === 0) return false;
        const p = crossingEdges[head];
        const q = crossingEdges[head + 1];
        const e = findEdge(p, q);
        if (e < 0) return false;
        if (!isConvex(e)) {
          crossingEdges.push(p, q);
          continue;
        }
        const c = origin[previous(e)];
        const d = origin[previous(twin[e])];
        flip(e);
        if (c === a || c === b || d === a || d === b) continue;
        if (orient(a, b, c) > 0 !== orient(a, b, d) > 0) crossingEdges.push(c, d);
      }
      edge = findEdge(a, b);
      if (edge < 0) return false;
    }
    if (fixed[edge]) return false;
    fixed[edge] = fixed[twin[edge]] = 1;
    return true;
  };

  for (let p = 0; p < count; p++) if (!insert(p)) return null;
  for (let l = 0, base = 0; l < loops.length; base += loops[l], l++) {
    for (let i = 0; i < loops[l]; i++) if (!enforce(base + i, base + ((i + 1) % loops[l]))) return null;
  }
  for (let e = 0; e < used; e++) stack.push(e);
  legalise();

  const isInside = new Uint8Array(used / 3);
  const triangles: number[] = [];
  const visit = (e: number): void => {
    const t = (e - (e % 3)) / 3;
    if (isInside[t]) return;
    isInside[t] = 1;
    stack.push(t);
  };
  const right: number[] = [];
  for (let l = 0, base = 0; l < loops.length; base += loops[l], l++) {
    for (let i = 0; i < loops[l]; i++) {
      const e = findEdge(base + i, base + ((i + 1) % loops[l]));
      if (e < 0) return null;
      visit(e);
      right.push(twin[e]);
    }
  }
  while (stack.length > 0) {
    const t = stack.pop()! * 3;
    for (let k = 0; k < 3; k++) {
      if (origin[t + k] >= count) return null;
      if (!fixed[t + k]) visit(twin[t + k]);
      triangles.push(origin[t + k]);
    }
  }
  for (const e of right) if (isInside[(e - (e % 3)) / 3]) return null;
  return Uint32Array.from(triangles);
}

/** Triangular lattice points inside the loops that keep clear of their edges, as packed xy. */
export function interiorPoints(xy: ArrayLike<number>, loops: readonly number[], spacing: number): number[] {
  let lowX = Infinity, lowY = Infinity, highX = -Infinity, highY = -Infinity;
  const count = xy.length / 2;
  for (let i = 0; i < count; i++) {
    lowX = Math.min(lowX, xy[i * 2]);
    highX = Math.max(highX, xy[i * 2]);
    lowY = Math.min(lowY, xy[i * 2 + 1]);
    highY = Math.max(highY, xy[i * 2 + 1]);
  }
  const rise = spacing * Math.sqrt(0.75);
  const columns = Math.ceil((highX - lowX) / spacing) + 1;
  const rows = Math.ceil((highY - lowY) / rise) + 1;
  if (!(columns * rows < MAX_GRID)) return [];
  const isBlocked = new Uint8Array(columns * rows);
  const crossings: number[][] = Array.from({ length: rows }, () => []);
  const clearance = 0.62 * spacing;
  const shift = (row: number): number => (row % 2) * 0.5 * spacing;

  for (let l = 0, base = 0; l < loops.length; base += loops[l], l++) {
    for (let i = 0; i < loops[l]; i++) {
      const a = (base + i) * 2;
      const b = (base + ((i + 1) % loops[l])) * 2;
      const ax = xy[a] - lowX, ay = xy[a + 1] - lowY;
      const bx = xy[b] - lowX, by = xy[b + 1] - lowY;
      const length2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
      const firstRow = Math.max(0, Math.ceil((Math.min(ay, by) - clearance) / rise));
      const lastRow = Math.min(rows - 1, Math.floor((Math.max(ay, by) + clearance) / rise));
      for (let row = firstRow; row <= lastRow; row++) {
        const y = row * rise;
        if (ay <= y !== by <= y) crossings[row].push(ax + ((y - ay) / (by - ay)) * (bx - ax));
        const first = Math.max(0, Math.ceil((Math.min(ax, bx) - clearance - shift(row)) / spacing));
        const last = Math.min(columns - 1, Math.floor((Math.max(ax, bx) + clearance - shift(row)) / spacing));
        for (let column = first; column <= last; column++) {
          const x = column * spacing + shift(row);
          const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length2));
          const distance2 = (x - ax - t * (bx - ax)) ** 2 + (y - ay - t * (by - ay)) ** 2;
          if (distance2 < clearance * clearance) isBlocked[column + columns * row] = 1;
        }
      }
    }
  }

  const points: number[] = [];
  crossings.forEach((row, r) => {
    row.sort((a, b) => a - b);
    for (let i = 0; i + 1 < row.length; i += 2) {
      const first = Math.max(0, Math.ceil((row[i] - shift(r)) / spacing));
      const last = Math.min(columns - 1, Math.floor((row[i + 1] - shift(r)) / spacing));
      for (let column = first; column <= last; column++) {
        if (isBlocked[column + columns * r]) continue;
        points.push(lowX + column * spacing + shift(r), lowY + r * rise);
      }
    }
  });
  return points;
}
