import { describe, expect, test } from "vitest";
import { GAP, PARTICLE } from "../src/liquid/loose.ts";
import { Mesher, type Jelly, type Surface } from "../src/liquid/mesher.ts";

type P = [number, number, number];
const mesher = new Mesher(4096, [5, 9, 13]);
const UP: P = [0, 1, 0];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** Middles of particles are at least this far inside of liquid. */
const RIM = 0.45 * GAP;

/**
 * Places in a shape as evenly far apart as in liquid at rest, but in no lattice that lies along the grid. `hold` moves
 * a place outside of the shape back to its border.
 */
function fill(volume: number, distance: (p: P) => number, hold: (p: P) => void): P[] {
  const all: P[] = [], edge = GAP * Math.cbrt(4), n = 16;
  for (let i = -n; i <= n; i++)
    for (let j = -n; j <= n; j++)
      for (let k = -n; k <= n; k++)
        for (const [u, v, w] of [[0, 0, 0], [0.5, 0.5, 0], [0.5, 0, 0.5], [0, 0.5, 0.5]] as const) {
          const a = (i + u) * edge, b = (j + v) * edge, c = (k + w) * edge;
          all.push([0.36 * a - 0.8 * b + 0.48 * c, 0.48 * a + 0.6 * b + 0.64 * c, -0.8 * a + 0.6 * c]);
        }
  const places = all.sort((p, q) => distance(p) - distance(q)).slice(0, Math.round(volume / PARTICLE)), wide = 1.5 * GAP;
  places.forEach(hold);
  for (let round = 0; round < 25; round++) {
    const push = places.map((): P => [0, 0, 0]);
    for (let i = 0; i < places.length; i++)
      for (let j = 0; j < i; j++) {
        const p = places[i]!, q = places[j]!, x = p[0] - q[0], y = p[1] - q[1], z = p[2] - q[2], far = Math.hypot(x, y, z) + 1e-9;
        if (far >= wide) continue;
        const much = (0.1 * GAP * (1 - far / wide)) / far;
        [x, y, z].forEach((v, k) => ((push[i]![k]! += much * v), (push[j]![k]! -= much * v)));
      }
    places.forEach((p, i) => {
      push[i]!.forEach((v, k) => (p[k]! += v));
      hold(p);
    });
  }
  return places;
}

/** The particles 1 above the table. */
function surface(places: readonly P[], wall?: readonly [number, number, number, number], volume = PARTICLE): Surface {
  const count = places.length;
  return {
    count,
    place: Float32Array.from(places.flatMap(([x, y, z]) => [x, y + 1, z])),
    volume: new Float32Array(count).fill(volume),
    kind: new Uint8Array(count),
    wall: Float32Array.from({ length: 4 * count }, (_, i) => wall?.[i % 4] ?? 0),
  };
}

/** The volume inside the triangles, and the vertices that they use, from the height of the particles. */
function look(liquid: Surface, coarse = false, jellies: readonly Jelly[] = []) {
  mesher.wrap(liquid, GAP, coarse, jellies);
  const at = (v: number): P => [mesher.position[3 * v]!, mesher.position[3 * v + 1]! - 1, mesher.position[3 * v + 2]!];
  let volume = 0;
  const used = new Set<number>();
  for (let i = 0; i < mesher.indices; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => mesher.index[i + k]!) as P;
    for (const v of [a, b, c]) used.add(v);
    const [p, q, r] = [at(a), at(b), at(c)];
    volume += (p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
  }
  const vertices = [...used].map((v) => ({ at: at(v), normal: [0, 1, 2].map((k) => mesher.normal[4 * v + k]! / 32767) as P }));
  return { volume, vertices };
}

/** Root mean square of the angles between the normals and the true ones, in degrees. */
function bumps(vertices: readonly { at: P; normal: P }[], normal: (p: P) => P | null): number {
  let sum = 0, count = 0;
  for (const v of vertices) {
    const right = normal(v.at);
    if (!right) continue;
    sum += Math.acos(Math.min(1, dot(v.normal, right))) ** 2;
    count++;
  }
  expect(count).toBeGreaterThan(100);
  return (Math.sqrt(sum / count) * 180) / Math.PI;
}

const outward = ([x, y, z]: P): P => { const r = Math.hypot(x, y, z); return [x / r, y / r, z / r]; };
function ballOf(radius: number): P[] {
  const most = radius - RIM;
  return fill((4 / 3) * Math.PI * radius ** 3, (p) => Math.hypot(...p), (p) => {
    const far = Math.hypot(...p);
    if (far > most) p.forEach((v, k) => (p[k] = (v * most) / far));
  });
}

/** A film on the plane y = 0, twice `HALF` wide. */
const HALF = 0.42;
function filmOf(layers: number): P[] {
  const within = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high), top = Math.max(RIM, layers * GAP - RIM);
  return fill(4 * HALF ** 2 * layers * GAP, ([x, y, z]) => Math.max(Math.abs(x) - HALF, Math.abs(z) - HALF, Math.abs(y - (layers / 2) * GAP) - (layers / 2) * GAP), (p) => {
    p[0] = within(p[0], RIM - HALF, HALF - RIM);
    p[1] = within(p[1], RIM, top);
    p[2] = within(p[2], RIM - HALF, HALF - RIM);
  });
}
const middle = ([x, , z]: P) => Math.abs(x) < 0.25 && Math.abs(z) < 0.25;

function threadOf(radius: number): P[] {
  const most = radius - RIM;
  return fill(Math.PI * radius ** 2 * 1.2, ([x, y, z]) => Math.max(Math.hypot(x, z) - radius, Math.abs(y) - 0.6), (p) => {
    const far = Math.hypot(p[0], p[2]);
    if (far > most) (p[0] *= most / far), (p[2] *= most / far);
    p[1] = Math.min(Math.max(p[1], -0.6), 0.6);
  });
}

describe.each([["fine", false, 1], ["coarse", true, 1.4]] as const)("the skin of loose liquid on the %s grid", (_, coarse, slack) => {
  test("is a smooth ball around a ball of particles, with their volume", () => {
    const liquid = surface(ballOf(0.3)), { volume, vertices } = look(liquid, coarse);
    expect(Math.abs(volume / (liquid.count * PARTICLE) - 1)).toBeLessThan(0.08 * slack);
    expect(bumps(vertices, outward)).toBeLessThan(2.5 * slack);
  });

  test("is smooth and keeps the volume of a thread", () => {
    const liquid = surface(threadOf(1.2 * GAP)), { volume, vertices } = look(liquid, coarse);
    expect(volume / (liquid.count * PARTICLE)).toBeGreaterThan(0.8);
    expect(volume / (liquid.count * PARTICLE)).toBeLessThan(1.2);
    expect(bumps(vertices, ([x, y, z]) => (Math.abs(y) > 0.4 ? null : outward([x, 0, z])))).toBeLessThan(6 * slack);
  });

  test("is flat on both sides of a film, and ends right in front of the wall under it", () => {
    const { vertices } = look(surface(filmOf(2), [...UP, 1]), coarse), inner = vertices.filter(({ at }) => middle(at));
    const under = inner.filter(({ normal }) => normal[1] < 0), over = inner.filter(({ normal }) => normal[1] > 0);
    expect(under.length).toBeGreaterThan(50);
    for (const { at, normal } of under) {
      expect(at[1]).toBeGreaterThan(0.005);
      expect(at[1]).toBeLessThan(0.011);
      expect(normal[1]).toBeLessThan(-0.999);
    }
    expect(bumps(over, () => UP)).toBeLessThan(3 * slack);
  });
});

test("a film thinner than the cells of the grid has no holes", () => {
  const places = filmOf(1), { vertices } = look(surface(places, [...UP, 1], 0.6 * PARTICLE));
  const over = vertices.filter(({ at, normal }) => middle(at) && normal[1] > 0);
  expect(over.length).toBeGreaterThan(200);
  for (const { at } of over) expect(at[1]).toBeGreaterThan(0.2 * GAP);
});

test("nothing is behind the wall", () => {
  const { vertices } = look(surface(ballOf(0.25).filter(([, y]) => y > RIM), [...UP, 1]));
  // The two sheets go on a little behind each other.
  for (const { at } of vertices) expect(at[1]).toBeGreaterThan(0.004);
});

test("jelly that bulges out of its wall moves the film along", () => {
  const position: number[] = [], normal: number[] = [];
  for (let x = -0.7; x < 0.7; x += 0.03) for (let z = -0.7; z < 0.7; z += 0.03) position.push(x, 1.02, z), normal.push(...UP);
  const jelly = { position: Float32Array.from(position), normal: Float32Array.from(normal) };
  const { vertices } = look(surface(filmOf(2), [...UP, 1]), false, [jelly]);
  for (const { at, normal: n } of vertices) if (middle(at) && n[1] < 0) expect(Math.abs(at[1] - 0.028)).toBeLessThan(0.002);
});

test("the skin moves along with the particles, wherever the grid is", () => {
  const places = ballOf(0.25), step = 0.06 * GAP, before = look(surface(places));
  const after = look(surface(places.map(([x, y, z]) => [x + step, y + step, z - step])));
  expect(Math.abs(after.volume / before.volume - 1)).toBeLessThan(0.002);
  const radius = ({ vertices }: typeof before, by: number) => {
    const all = vertices.map(({ at: [x, y, z] }) => Math.hypot(x - by, y - by, z + by));
    return all.reduce((sum, r) => sum + r, 0) / all.length;
  };
  expect(Math.abs(radius(after, step) - radius(before, 0))).toBeLessThan(0.01 * GAP);
});

describe("drops", () => {
  test("one by itself is a ball of its volume", () => {
    const { volume, vertices } = look(surface([[0, 0, 0]]));
    expect(volume / PARTICLE).toBeCloseTo(1, 2);
    expect(bumps(vertices, outward)).toBeLessThan(0.5);
  });

  test("one on the table or at a wall keeps its volume", () => {
    for (const high of [0, 0.02, 0.05, 0.2]) {
      const liquid = surface([[0, high - 1, 0]]), wall = surface([[0, high + 0.01, 0]], [...UP, 1]);
      expect(look(liquid).volume / PARTICLE).toBeGreaterThan(0.85);
      expect(look(wall).volume / PARTICLE).toBeGreaterThan(0.75);
      for (const { at } of look(wall).vertices) expect(at[1]).toBeGreaterThan(0.005);
    }
  });

  test("two that come together stay about as large as they were", () => {
    for (let apart = 3; apart > 0.8; apart -= 0.1) {
      const share = look(surface([[0, 0, 0], [apart * GAP, 0, 0]])).volume / (2 * PARTICLE);
      expect(share).toBeGreaterThan(0.6);
      expect(share).toBeLessThan(1.3);
    }
  });

  test("one without volume does not show, and one with little of it hardly changes a film", () => {
    const liquid = surface(filmOf(2), [...UP, 1]), all = look(liquid).volume;
    liquid.volume[200] = 0;
    const without = look(liquid).volume;
    liquid.volume[200] = 0.02 * PARTICLE;
    expect(Math.abs(all - without)).toBeLessThan(2 * PARTICLE);
    expect(Math.abs(look(liquid).volume - without)).toBeLessThan(0.1 * PARTICLE);
    const none = look(surface([[0, 0, 0], [0.03, 0, 0]], undefined, 0));
    expect(none.vertices.length).toBe(0);
  });

  test("thousands of them all show", () => {
    const places = Array.from({ length: 4000 }, (_, i): P => [0.3 * (i % 16), 0.3 * (Math.floor(i / 16) % 16), 0.3 * Math.floor(i / 256)]);
    expect(look(surface(places)).volume / (4000 * PARTICLE)).toBeCloseTo(1, 1);
  });
});

test("each vertex has the code of the nearest liquid", () => {
  const liquid = surface([...ballOf(0.12), ...ballOf(0.12).map(([x, y, z]): P => [x + 0.6, y, z])]);
  liquid.kind.fill(2, liquid.count / 2);
  look(liquid);
  expect(mesher.recoded).toBe(true);
  for (let v = 0; v < mesher.vertices; v++) expect(mesher.code[v]).toBe(mesher.position[3 * v]! < 0.3 ? 5 : 13);
});

describe("drops far apart", () => {
  /** Drops of a few particles, scattered over a picture that is held upright, as they hang in the sky when nothing weighs anything. */
  const drops = (seed: number, gap: number, tall: number): { middles: P[]; liquid: Surface } => {
    let state = seed;
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
    const middles = Array.from({ length: 40 }, (): P => [6 * random() - 3, tall * (random() - 0.5), 2 * random() - 8]);
    // And some that stand right above each other, at every distance.
    for (let i = 0; i < 40; i++) middles.push([0.3 * (i % 5), -tall / 2 + (i / 40) * tall, -7]);
    const around: P[] = [[0, 0, 0], [0.8, 0, 0], [0, 0.8, 0], [0, 0, 0.8], [-0.8, 0, 0], [0, -0.8, 0], [0, 0, -0.8]];
    const places = middles.flatMap((at) => around.map((off) => at.map((v, k) => v + gap * off[k]!) as P)), count = places.length;
    return { middles, liquid: { count, place: Float32Array.from(places.flat()), volume: new Float32Array(count).fill(gap ** 3), kind: new Uint8Array(count), wall: new Float32Array(4 * count) } };
  };
  const longest = (): number => {
    let long = 0;
    for (let i = 0; i < mesher.indices; i++) {
      const a = 3 * mesher.index[i]!, b = 3 * mesher.index[i % 3 === 2 ? i - 2 : i + 1]!, { position: p } = mesher;
      long = Math.max(long, Math.hypot(p[a]! - p[b]!, p[a + 1]! - p[b + 1]!, p[a + 2]! - p[b + 2]!));
    }
    return long;
  };

  test("are never joined by a line across the picture", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const gap = 0.104 + 0.0015 * seed, { liquid, middles } = drops(seed, gap, 25);
      mesher.wrap(liquid, gap, seed % 2 === 0, [], true);
      expect(longest()).toBeLessThan(4 * gap);
      // Each of them is there, too.
      for (const at of middles) {
        let near = Infinity;
        for (let v = 0; v < 3 * mesher.vertices; v += 3) near = Math.min(near, Math.hypot(mesher.position[v]! - at[0], mesher.position[v + 1]! - at[1], mesher.position[v + 2]! - at[2]));
        expect(near).toBeLessThan(3 * gap);
      }
    }
  });
});
