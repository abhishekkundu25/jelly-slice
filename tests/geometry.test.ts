import { describe, expect, it } from "vitest";
import { SurfaceKind } from "../src/core/types.ts";
import type { BodyShape, BodyState, CutPlane, CutResult, MouldId, Vec3 } from "../src/core/types.ts";
import { createMould, cutBody, deformSurface, surfaceVolume } from "../src/geometry/index.ts";

const MOULDS: MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus"];

/** Those that come later in the game, as coarse as they are there. */
const LATER: MouldId[] = ["roll", "cat", "planet", "avocado", "egg", "medusa", "cake"];

function createRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function stateOf(shape: BodyShape, position: Float32Array = shape.lattice.nodeRest): BodyState {
  return { id: 1, shape, position, velocity: new Float32Array(position.length) };
}

function planeAt(origin: Vec3, normal: Vec3, roughness = 0, seed = 1): CutPlane {
  const length = Math.hypot(...normal);
  return { origin, normal: [normal[0] / length, normal[1] / length, normal[2] / length], roughness, seed };
}

function deform(shape: BodyShape, position: Float32Array): { position: Float32Array; normal: Float32Array } {
  const size = shape.surface.rest.length;
  const out = { position: new Float32Array(size), normal: new Float32Array(size) };
  deformSurface(shape, position, out);
  return out;
}

function inheritedPosition(source: Float32Array, sourceNode: Uint32Array): Float32Array {
  const position = new Float32Array(sourceNode.length * 3);
  sourceNode.forEach((from, node) => position.set(source.subarray(from * 3, from * 3 + 3), node * 3));
  return position;
}

/** Bends, twists, squashes and ripples node positions around their centre. */
function warp(position: Float32Array, random: () => number): Float32Array {
  const signed = (scale: number): number => (random() - 0.5) * 2 * scale;
  const twist = signed(0.8);
  const bend = signed(0.5);
  const squash = 1 - 0.5 * random();
  const ripple = signed(0.12);
  const phase = random() * 6;
  const middle = [0, 0, 0];
  position.forEach((value, i) => (middle[i % 3] += (value * 3) / position.length));
  const out = new Float32Array(position.length);
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i] - middle[0];
    const y = position[i + 1] - middle[1];
    const z = position[i + 2] - middle[2];
    const angle = twist * y;
    const spread = 1 / Math.sqrt(squash);
    out[i] = middle[0] + spread * (x * Math.cos(angle) - z * Math.sin(angle)) + bend * y * y;
    out[i + 1] = middle[1] + squash * y + ripple * Math.sin(3 * x + phase);
    out[i + 2] = middle[2] + spread * (x * Math.sin(angle) + z * Math.cos(angle));
  }
  return out;
}

function countComponents(size: number, groups: ArrayLike<number>, groupSize: number): number {
  const parent = Array.from({ length: size }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (let i = 0; i < groups.length; i++) parent[find(groups[i])] = find(groups[i - (i % groupSize)]);
  return new Set(parent.map((_, i) => find(i))).size;
}

/** Everything that must hold for any body, however it was made. */
function findDefects(shape: BodyShape): string[] {
  const defects: string[] = [];
  const { rest, restNormal, kind, indices } = shape.surface;
  const vertexCount = kind.length;
  const ids = new Map<string, number>();
  const pointOf = Array.from({ length: vertexCount }, (_, v) => {
    const key = `${rest[v * 3]},${rest[v * 3 + 1]},${rest[v * 3 + 2]}`;
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key)!;
  });
  const pointCount = ids.size;
  const triangles = Array.from(indices, (v) => pointOf[v]);

  const opposite = new Map<number, number>();
  const degree = new Int32Array(pointCount);
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i];
    const b = triangles[i % 3 === 2 ? i - 2 : i + 1];
    const edge = a * pointCount + b;
    if (a === b) defects.push("collapsed triangle");
    if (opposite.has(edge)) defects.push("edge used twice");
    opposite.set(edge, triangles[i % 3 === 0 ? i + 2 : i - 1]);
    degree[a]++;
  }
  const spoke = new Int32Array(pointCount);
  for (const edge of opposite.keys()) {
    const a = Math.floor(edge / pointCount);
    const b = edge % pointCount;
    if (!opposite.has(b * pointCount + a)) defects.push("open edge");
    spoke[a] = b;
  }
  if (defects.length === 0) {
    for (let p = 0; p < pointCount; p++) {
      let turns = 0;
      let at = spoke[p];
      do {
        at = opposite.get(p * pointCount + at)!;
        turns++;
      } while (at !== spoke[p] && turns < 1000);
      if (turns !== degree[p]) defects.push("two fans at one point");
    }
  }
  if (countComponents(pointCount, triangles, 3) !== 1) defects.push("surface not connected");

  const { cells, fill, nodeRest, cellSize } = shape.lattice;
  if (countComponents(nodeRest.length / 3, cells, 8) !== 1) defects.push("lattice not connected");
  if (fill.length * 8 !== cells.length) defects.push("fill does not match cells");
  let filled = 0;
  for (const part of fill) {
    if (!(part > 0 && part <= 1)) defects.push(`fill ${part}`);
    filled += part * cellSize ** 3;
  }
  if (Math.abs(filled - shape.volume) > 0.01 * shape.volume + fill.length * 1e-6) {
    defects.push(`filled ${filled} of volume ${shape.volume}`);
  }
  if (!(shape.volume > 0) || Math.abs(surfaceVolume(shape.surface) - shape.volume) > 1e-5) defects.push("volume");

  const atRest = deform(shape, nodeRest).position;
  if (!atRest.every((value, i) => Math.abs(value - rest[i]) < 1e-4)) defects.push("embedding");
  if (!shape.embedding.uvw.every((value) => value > -0.4 && value < 1.4)) defects.push("binding far outside a cell");
  for (let v = 0; v < vertexCount; v++) {
    const length = Math.hypot(restNormal[v * 3], restNormal[v * 3 + 1], restNormal[v * 3 + 2]);
    if (!(Math.abs(length - 1) < 1e-4)) defects.push("normal not unit");
  }
  return [...new Set(defects)];
}

/** Mean cosine between vertex normals and the triangles around them. */
function normalAgreement(shape: BodyShape, positions: Float32Array, normals: Float32Array): number {
  const { indices } = shape.surface;
  let sum = 0;
  let area = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    const u = [0, 1, 2].map((k) => positions[b + k] - positions[a + k]);
    const v = [0, 1, 2].map((k) => positions[c + k] - positions[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    area += 3 * Math.hypot(...n);
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) sum += n[k] * normals[p + k];
  }
  return sum / area;
}

const totalVolume = (result: CutResult): number =>
  result.pieces.reduce((sum, piece) => sum + piece.shape.volume, 0);

describe("moulds", () => {
  it.each(MOULDS)("%s is a sound body of the agreed size", (id) => {
    const shape = createMould(id);
    expect(findDefects(shape)).toEqual([]);
    const { rest, kind } = shape.surface;
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    rest.forEach((value, i) => {
      low[i % 3] = Math.min(low[i % 3], value);
      high[i % 3] = Math.max(high[i % 3], value);
    });
    expect(low[1]).toBe(0);
    expect(high[1]).toBeGreaterThan(0.75);
    expect(high[1]).toBeLessThan(id === "bunny" ? 1.8 : 1.5);
    expect(high[0]).toBeCloseTo(-low[0], 1);
    expect(high[0]).toBeGreaterThan(0.5);
    expect(high[0]).toBeLessThan(1.15);
    expect(kind.length).toBeGreaterThan(8000);
    expect(kind.length).toBeLessThan(17000);
    expect(kind.every((value) => value === SurfaceKind.Skin)).toBe(true);
    expect(normalAgreement(shape, rest, shape.surface.restNormal)).toBeGreaterThan(0.99);
  });

  it("gives the pudding 500 to 900 cells and honours a cell size", () => {
    const cellCount = createMould("pudding").lattice.fill.length;
    expect(cellCount).toBeGreaterThan(500);
    expect(cellCount).toBeLessThan(900);
    const coarse = createMould("pudding", 0.3);
    expect(coarse.lattice.cellSize).toBe(0.3);
    expect(findDefects(coarse)).toEqual([]);
  });

  it("measures volume", () => {
    expect(createMould("cube").volume).toBeCloseTo(1.4 ** 3, 1);
  });
});

describe("deformSurface", () => {
  it("follows a rotation and keeps normals square to the surface under a shear", () => {
    const shape = createMould("bear");
    const { nodeRest } = shape.lattice;
    const cycle = (values: Float32Array): Float32Array =>
      values.map((_, i) => (i % 3 === 0 ? values[i + 2] : values[i - 1]));
    const turned = deform(shape, cycle(nodeRest));
    const expected = { position: cycle(shape.surface.rest), normal: cycle(shape.surface.restNormal) };
    expect(turned.position.every((value, i) => Math.abs(value - expected.position[i]) < 1e-4)).toBe(true);
    expect(turned.normal.every((value, i) => Math.abs(value - expected.normal[i]) < 1e-4)).toBe(true);
    const sheared = nodeRest.map((value, i) => (i % 3 === 0 ? value + 0.8 * nodeRest[i + 1] : value));
    const surface = deform(shape, sheared);
    expect(normalAgreement(shape, surface.position, surface.normal)).toBeGreaterThan(0.99);
  });

  it("stays finite when cells are flat, inverted or collapsed", () => {
    const shape = createMould("pudding");
    const { nodeRest } = shape.lattice;
    const poses = [
      nodeRest.map((value, i) => (i % 3 === 1 ? 0 : value)),
      nodeRest.map((value) => -value),
      nodeRest.map(() => 0.5),
    ];
    for (const pose of poses) {
      const { position, normal } = deform(shape, pose);
      expect(position.every(Number.isFinite)).toBe(true);
      for (let v = 0; v < normal.length; v += 3) {
        const length = Math.hypot(normal[v], normal[v + 1], normal[v + 2]);
        if (!(Math.abs(length - 1) < 1e-4)) expect.fail(`normal of length ${length}`);
      }
    }
  });
});

describe("cutBody", () => {
  it.each(MOULDS)("splits a bent %s and keeps its volume", (id) => {
    const shape = createMould(id);
    const position = warp(shape.lattice.nodeRest, createRandom(5));
    for (const roughness of [0, 0.08]) {
      const result = cutBody(stateOf(shape, position), planeAt([0.02, 0.4, 0.01], [1, 0.2, 0.4], roughness))!;
      expect(result.pieces.length).toBeGreaterThanOrEqual(2);
      expect(new Set(result.pieces.map((piece) => piece.side))).toEqual(new Set([1, -1]));
      for (const piece of result.pieces) expect(findDefects(piece.shape)).toEqual([]);
      expect(Math.abs(totalVolume(result) - shape.volume)).toBeLessThan(0.01 * shape.volume);
    }
  });

  it("puts clean faces on the plane, facing away from the piece", () => {
    const shape = createMould("pudding");
    const position = warp(shape.lattice.nodeRest, createRandom(8));
    const plane = planeAt([0, 0.4, 0], [1, 0.3, 0.2]);
    const result = cutBody(stateOf(shape, position), plane)!;
    for (const { shape: piece, sourceNode, side } of result.pieces) {
      const surface = deform(piece, inheritedPosition(position, sourceNode));
      let faceCount = 0;
      piece.surface.kind.forEach((kind, v) => {
        expect(kind).not.toBe(SurfaceKind.Torn);
        const at = (values: Float32Array, origin: Vec3): number =>
          plane.normal.reduce((sum, n, k) => sum + n * (values[v * 3 + k] - origin[k]), 0);
        const distance = at(surface.position, plane.origin);
        if (distance * side < -1e-3) expect.fail(`vertex ${distance} on the wrong side`);
        if (kind !== SurfaceKind.Cut) return;
        faceCount++;
        if (Math.abs(distance) > 1e-3) expect.fail(`cut face ${distance} off the plane`);
        const facing = at(surface.normal, [0, 0, 0]) * -side;
        if (facing < 0.99) expect.fail(`cut face normal ${facing}`);
      });
      expect(faceCount).toBeGreaterThan(500);
    }
  });

  it("makes torn faces rough, repeatable and different per seed", () => {
    const state = stateOf(createMould("dome"));
    const tear = (seed: number): CutResult => cutBody(state, planeAt([0, 0.5, 0], [1, 0, 0], 0.08, seed))!;
    const first = tear(3);
    expect(tear(3)).toEqual(first);
    expect(tear(4).pieces[0].shape.volume).not.toBe(first.pieces[0].shape.volume);
    const { kind, rest } = first.pieces[0].shape.surface;
    const depths = [...kind].flatMap((value, v) => (value === SurfaceKind.Torn ? [rest[v * 3]] : []));
    expect(Math.max(...depths) - Math.min(...depths)).toBeGreaterThan(0.05);
    expect(Math.max(...depths.map(Math.abs))).toBeLessThan(0.13);
  });

  it("does not move or reshade the skin at the moment of the cut", () => {
    const shape = createMould("pudding");
    const position = warp(shape.lattice.nodeRest, createRandom(12));
    const before = deform(shape, position);
    const vertexAt = new Map<string, number>();
    const key = (rest: Float32Array, v: number): string => rest.subarray(v * 3, v * 3 + 3).join();
    shape.surface.kind.forEach((_, v) => vertexAt.set(key(shape.surface.rest, v), v));
    const result = cutBody(stateOf(shape, position), planeAt([0, 0.4, 0], [0.3, 0.1, 1]))!;

    const seam = new Map<string, number[]>();
    for (const piece of result.pieces) {
      const after = deform(piece.shape, inheritedPosition(position, piece.sourceNode));
      piece.shape.surface.kind.forEach((kind, v) => {
        if (kind !== SurfaceKind.Skin) return;
        const normal = [...after.normal.subarray(v * 3, v * 3 + 3)];
        const id = key(piece.shape.surface.rest, v);
        const old = vertexAt.get(id);
        const other = seam.get(id);
        const reference = old !== undefined ? [...before.normal.subarray(old * 3, old * 3 + 3)] : other;
        if (old !== undefined) {
          for (let k = 0; k < 3; k++) {
            if (Math.abs(after.position[v * 3 + k] - before.position[old * 3 + k]) > 1e-3) expect.fail("skin moved");
          }
        } else if (!other) seam.set(id, normal);
        if (!reference) return;
        const agreement = reference.reduce((sum, n, k) => sum + n * normal[k], 0);
        if (agreement < 0.999) expect.fail(`normals differ, cosine ${agreement}`);
      });
    }
    expect(seam.size).toBeGreaterThan(50);
  });

  it("welds the copies of each shared node across the cut", () => {
    const shape = createMould("ring");
    const { pieces, welds } = cutBody(stateOf(shape), planeAt([0, 0.4, 0], [1, 0, 0.1]))!;
    const seen = new Set<string>();
    for (const { pieceA, nodeA, pieceB, nodeB } of welds) {
      expect(pieces[pieceA].side).toBe(-pieces[pieceB].side);
      expect(pieces[pieceA].sourceNode[nodeA]).toBe(pieces[pieceB].sourceNode[nodeB]);
      seen.add([pieceA, nodeA, pieceB, nodeB].join());
    }
    expect(seen.size).toBe(welds.length);
    const holders = new Map<number, Set<number>>();
    pieces.forEach((piece) =>
      piece.sourceNode.forEach((node) => holders.set(node, (holders.get(node) ?? new Set()).add(piece.side))),
    );
    const shared = [...holders].filter(([, sides]) => sides.size === 2).map(([node]) => node);
    const welded = new Set(welds.map((weld) => pieces[weld.pieceA].sourceNode[weld.nodeA]));
    expect([...welded].sort()).toEqual(shared.sort());
    pieces.forEach((piece) => {
      piece.sourceNode.forEach((from, node) => {
        for (let k = 0; k < 3; k++) {
          expect(piece.shape.lattice.nodeRest[node * 3 + k]).toBe(shape.lattice.nodeRest[from * 3 + k]);
        }
      });
      expect(new Set(piece.sourceNode).size).toBe(piece.sourceNode.length);
    });
  });

  it("cuts a ring across into two arcs, and flat into two rings with holed faces", () => {
    const state = stateOf(createMould("ring"));
    const genus = ({ surface }: BodyShape): number => {
      const points = new Set(Array.from({ length: surface.kind.length }, (_, v) => surface.rest.subarray(v * 3, v * 3 + 3).join()));
      return 1 - (points.size - surface.indices.length / 6) / 2;
    };
    expect(cutBody(state, planeAt([0, 0.4, 0], [1, 0, 0]))!.pieces.map((p) => genus(p.shape))).toEqual([0, 0]);
    expect(cutBody(state, planeAt([0, 0.4, 0], [0, 1, 0]))!.pieces.map((p) => genus(p.shape))).toEqual([1, 1]);
  });

  it("separates parts that the cut disconnects", () => {
    const result = cutBody(stateOf(createMould("star")), planeAt([0, 0.4, 0.72], [0, 0, 1]))!;
    expect(result.pieces.map((piece) => piece.side).sort()).toEqual([-1, 1, 1]);
  });

  it("returns null when the plane misses, shaves dust or repeats an earlier cut", () => {
    const state = stateOf(createMould("cube"));
    expect(cutBody(state, planeAt([3, 0, 0], [1, 0, 0]))).toBeNull();
    expect(cutBody(state, planeAt([0, 1.399, 0], [0, 1, 0]))).toBeNull();
    expect(cutBody(state, planeAt([0, 0.001, 0], [0, 1, 0]))).toBeNull();
    const plane = planeAt([0.1, 0.4, 0], [1, 0.5, 0.2]);
    for (const { shape, sourceNode } of cutBody(state, plane)!.pieces) {
      expect(cutBody(stateOf(shape, inheritedPosition(state.position, sourceNode)), plane)).toBeNull();
    }
  });

  it("survives broken input", () => {
    const shape = createMould("pudding");
    const { nodeRest } = shape.lattice;
    const plane = planeAt([0.01, 0.4, 0], [1, 0.1, 0], 0.05);
    const cut = (pose: Float32Array): CutResult | null => cutBody(stateOf(shape, pose), plane);
    expect(cut(nodeRest.map((value, i) => (i === 330 ? NaN : value)))).toBeNull();
    expect(cut(nodeRest.map((value, i) => (i === 330 ? Infinity : value)))).toBeNull();
    const poses = [
      nodeRest.map((value, i) => (i === 330 ? 1e5 : value)),
      nodeRest.map((value) => value * 1e4),
      nodeRest.map((value, i) => (i % 3 === 1 ? 0 : value)),
      nodeRest.map((value) => -value),
      nodeRest.map(() => 0),
    ];
    for (const pose of poses) {
      for (const piece of cut(pose)?.pieces ?? []) expect(findDefects(piece.shape)).toEqual([]);
    }
  });

  it("makes thin slices, thinner than a cell", () => {
    let state = stateOf(createMould("cube"));
    for (let i = 0; i < 6; i++) {
      const result = cutBody(state, planeAt([0.6 - i * 0.05, 0.5, 0], [1, 0.02, 0]))!;
      expect(result.pieces).toHaveLength(2);
      for (const piece of result.pieces) expect(findDefects(piece.shape)).toEqual([]);
      state = stateOf(result.pieces.find((piece) => piece.side < 0)!.shape);
    }
  });

  it("keeps the vertex count in proportion to the surface", () => {
    const random = createRandom(77);
    let shape = createMould("pudding");
    for (let i = 0; i < 12; i++) {
      const middle = [0, 1, 2].map((k) => {
        const values = shape.surface.rest.filter((_, j) => j % 3 === k);
        return values.reduce((sum, value) => sum + value, 0) / values.length;
      }) as [number, number, number];
      const result = cutBody(stateOf(shape), planeAt(middle, [random() - 0.5, random() - 0.5, random() - 0.5], 0.02, i));
      if (!result) break;
      shape = result.pieces.reduce((a, b) => (a.shape.volume > b.shape.volume ? a : b)).shape;
      const { rest, indices } = shape.surface;
      let area = 0;
      for (let t = 0; t < indices.length; t += 3) {
        const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
        const u = [0, 1, 2].map((k) => rest[b + k] - rest[a + k]);
        const v = [0, 1, 2].map((k) => rest[c + k] - rest[a + k]);
        area += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      }
      expect(shape.surface.kind.length / area).toBeLessThan(3500);
    }
  });
});

describe("repeated cuts in deformed states", () => {
  const boxOf = ({ surface: { rest } }: BodyShape): number[] => [0, 1, 2].flatMap((k) => {
    const list = Array.from({ length: rest.length / 3 }, (_, i) => rest[3 * i + k]!);
    return [Math.min(...list), -Math.max(...list)];
  });
  const all = [...MOULDS.map((id, i) => [id, i + 1, createMould(id)] as const), ...LATER.map((id, i) => [id, i + 21, createMould(id, 0.24, 0.06)] as const)];
  it.each(all)("%s survives 100 random cuts", (id, seed, shape) => {
    const random = createRandom(seed * 1009);
    expect(findDefects(shape)).toEqual([]);
    let bodies = [{ shape, position: warp(shape.lattice.nodeRest, random), depth: 0 }];
    let cuts = 0;
    let deepest = 0;
    for (let i = 0; i < 100; i++) {
      const picked = Math.floor(random() * bodies.length);
      const body = bodies[picked];
      const position = random() < 0.6 ? warp(body.position, random) : body.position;
      const surface = deform(body.shape, position).position, box = boxOf(body.shape);
      const a = Math.floor((random() * surface.length) / 3) * 3;
      const b = Math.floor((random() * surface.length) / 3) * 3;
      const origin = [0, 1, 2].map((k) => (surface[a + k] + surface[b + k]) / 2) as [number, number, number];
      const roughness = random() < 0.4 ? 0.02 + 0.1 * random() : 0;
      const normal: Vec3 = [random() - 0.5, random() - 0.5, random() - 0.5];
      const result = cutBody(stateOf(body.shape, position), planeAt(origin, normal, roughness, i));
      if (!result) {
        expect(body.shape.volume, `cut ${i} of a large piece failed`).toBeLessThan(0.15);
        continue;
      }
      cuts++;
      expect(Math.abs(totalVolume(result) - body.shape.volume)).toBeLessThan(Math.max(0.01 * body.shape.volume, 2e-4));
      const parts = result.pieces.map((piece) => {
        expect(findDefects(piece.shape), `cut ${i} of a ${id}`).toEqual([]);
        // No spikes: nothing stands out of what was cut.
        boxOf(piece.shape).forEach((side, k) => expect(side).toBeGreaterThan(box[k]! - 1e-3));
        const inherited = inheritedPosition(position, piece.sourceNode);
        const deformed = deform(piece.shape, inherited);
        expect(deformed.position.every(Number.isFinite) && deformed.normal.every(Number.isFinite)).toBe(true);
        return { shape: piece.shape, position: inherited, depth: body.depth + 1 };
      });
      deepest = Math.max(deepest, body.depth + 1);
      bodies = [...bodies.slice(0, picked), ...bodies.slice(picked + 1), ...parts];
    }
    expect(cuts).toBeGreaterThan(40);
    expect(deepest).toBeGreaterThanOrEqual(7);
  }, 60_000);
});
