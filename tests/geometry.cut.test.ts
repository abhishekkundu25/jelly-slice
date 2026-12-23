import { describe, expect, test } from "vitest";
import { differences, firstDifference } from "../bench/cut-same.ts";
import { Bench, type Engine, MOULDS, randomOf, SCENES } from "../bench/cut-scenes.ts";
import * as reference from "../bench/reference-geometry/geometry/index.ts";
import { createPhysics as createReferencePhysics } from "../bench/reference-geometry/physics/index.ts";
import { Seams as ReferenceSeams } from "../bench/reference-geometry/seams.ts";
import type { BodyShape, BodyState, CutPlane, DeformedSurface, Vec3 } from "../src/core/types.ts";
import * as geometry from "../src/geometry/index.ts";
import { Seams } from "../src/geometry/seams.ts";
import { createPhysics } from "../src/physics/index.ts";

const now: Engine = { ...geometry, createPhysics, createSeams: () => new Seams() };
const before: Engine = { ...reference, createPhysics: createReferencePhysics, createSeams: () => new ReferenceSeams() };

const stateOf = (shape: BodyShape, position: Float32Array): BodyState => ({ id: 1, shape, position, velocity: position });

function unit(random: () => number): Vec3 {
  const v = [random() - 0.5, random() - 0.5, random() - 0.5];
  return v.map((x) => x / Math.hypot(...v)) as unknown as Vec3;
}

/** Twists, bends and dents the nodes, and tears them out of place now and then. */
function warp(rest: Float32Array, random: () => number): Float32Array {
  const [twist, bend, dent, phase] = [2 * random() - 1, random() - 0.5, 0.2 * random() - 0.1, 6 * random()];
  const mess = random() < 0.1 ? 0.1 : 0;
  return rest.map((_, i) => {
    const at = i - (i % 3);
    const [x, y, z] = [rest[at], rest[at + 1] - 0.5, rest[at + 2]];
    const turned = [
      x * Math.cos(twist * y) - z * Math.sin(twist * y) + bend * y * y,
      0.5 + y + dent * Math.sin(3 * x + phase),
      x * Math.sin(twist * y) + z * Math.cos(twist * y),
    ];
    return turned[i % 3] + mess * (random() - 0.5);
  });
}

function planeThrough(position: Float32Array, random: () => number): CutPlane {
  const node = () => 3 * Math.floor((random() * position.length) / 3);
  const [a, b] = [node(), node()];
  const origin = [0, 1, 2].map((k) => (position[a + k] + position[b + k]) / 2) as unknown as Vec3;
  return { origin, normal: unit(random), roughness: random() < 0.5 ? 0.02 + 0.1 * random() : 0, seed: Math.floor(1e6 * random()) };
}

describe("the compiled cutter", () => {
  test.each(MOULDS)("makes the same pieces of a %s as the reference, bit for bit", (mould) => {
    const random = randomOf(1 + MOULDS.indexOf(mould));
    const shapes = [reference.createMould(mould)];
    let cuts = 0;
    for (let i = 0; i < 40; i++) {
      const at = Math.floor(random() * shapes.length);
      const position = warp(shapes[at].lattice.nodeRest, random);
      const plane = planeThrough(position, random);
      const expected = reference.cutBody(stateOf(shapes[at], position), plane);
      expect(firstDifference(geometry.cutBody(stateOf(shapes[at], position), plane), expected)).toBeNull();
      if (!expected) continue;
      cuts++;
      shapes.splice(at, 1, ...expected.pieces.map((piece) => piece.shape));
    }
    expect(cuts).toBeGreaterThan(8);
  });

  test("cuts nothing where the reference cuts nothing", () => {
    const shape = reference.createMould("cube");
    const { nodeRest } = shape.lattice;
    const broken = nodeRest.map((x, i) => (i === 40 ? NaN : x));
    const plane: CutPlane = { origin: [0, 0.4, 0], normal: [1, 0, 0], roughness: 0, seed: 1 };
    expect(geometry.cutBody(stateOf(shape, broken), plane)).toBeNull();
    expect(geometry.cutBody(stateOf(shape, nodeRest), { ...plane, origin: [9, 0, 0] })).toBeNull();
  });

  test("gives the same pieces whatever was cut before", () => {
    const shape = reference.createMould("star");
    const plane: CutPlane = { origin: [0, 0.4, 0], normal: [1, 0, 0], roughness: 0.08, seed: 5 };
    const cut = () => geometry.cutBody(stateOf(shape, shape.lattice.nodeRest), plane);
    const first = cut();
    geometry.cutBody(stateOf(shape, shape.lattice.nodeRest), { ...plane, normal: [0, 0, 1], seed: 9 });
    expect(firstDifference(cut(), first)).toBeNull();
  });
});

describe("a play", () => {
  test.each(Object.keys(SCENES))("of the scene '%s' ends like that of the reference", (scene) => {
    const [a, b] = [new Bench(before), new Bench(now)];
    SCENES[scene](a, "bear");
    SCENES[scene](b, "bear");
    expect(differences(a, b)).toEqual([]);
  });
});

describe("seams", () => {
  test("open and close like those of the reference while pieces come, move and go", () => {
    const random = randomOf(23);
    const [seams, expected] = [new Seams(), new ReferenceSeams()];
    interface Piece { shape: BodyShape; surface: DeformedSurface; offset: Vec3; gap: Float32Array; expected: Float32Array }
    const pieces = new Map<number, Piece>();
    let id = 0;
    let closed = 0;
    const move = ({ shape, surface, offset }: Piece) =>
      geometry.deformSurface(shape, shape.lattice.nodeRest.map((x, i) => x + offset[i % 3]), surface);
    const add = (shape: BodyShape, offset: Vec3) => {
      const size = shape.surface.rest.length;
      const surface = { position: new Float32Array(size), normal: new Float32Array(size) };
      const piece: Piece = { shape, surface, offset, gap: new Float32Array(), expected: new Float32Array() };
      move(piece);
      piece.gap = seams.add(++id, shape, surface);
      piece.expected = expected.add(id, shape, surface);
      pieces.set(id, piece);
    };
    const remove = (gone: number) => {
      pieces.delete(gone);
      seams.remove(gone);
      expected.remove(gone);
    };
    add(reference.createMould("cube"), [0, 0, 0]);
    for (let frame = 0; frame < 60; frame++) {
      const [at, piece] = [...pieces][Math.floor(random() * pieces.size)];
      if (pieces.size < 14 && random() < 0.6) {
        const { nodeRest } = piece.shape.lattice;
        const cut = geometry.cutBody(stateOf(piece.shape, nodeRest), planeThrough(nodeRest, random));
        if (cut) {
          remove(at);
          for (const { shape } of cut.pieces) add(shape, piece.offset);
        }
      } else if (pieces.size > 9) remove(at);
      for (const piece of pieces.values()) {
        if (random() < 0.7) continue;
        piece.offset = piece.offset.map((x) => x + 0.04 * (random() - 0.5)) as unknown as Vec3;
        move(piece);
      }
      expect(seams.update()).toEqual(expected.update());
      for (const [name, piece] of pieces) {
        expect(firstDifference(piece.gap, piece.expected, `gap of ${name} in frame ${frame}`)).toBeNull();
        closed += piece.gap.filter((gap) => gap < 0.02).length;
      }
    }
    expect(closed).toBeGreaterThan(1000);
  });

  test("keep the gaps of the others when their memory is tidied up", () => {
    const [seams, expected] = [new Seams(), new ReferenceSeams()];
    const shape = reference.createMould("cube");
    const cut = geometry.cutBody(stateOf(shape, shape.lattice.nodeRest), { origin: [0, 0.4, 0], normal: [1, 0, 0], roughness: 0, seed: 1 })!;
    const surfaces = cut.pieces.map(({ shape }) => ({ position: shape.surface.rest.slice(), normal: shape.surface.restNormal.slice() }));
    const gaps = cut.pieces.map(({ shape }, i) => [seams.add(i, shape, surfaces[i]), expected.add(i, shape, surfaces[i])]);
    for (let i = 0; i < 60; i++) {
      seams.add(2, cut.pieces[0].shape, surfaces[0]);
      seams.remove(2);
      expected.add(2, cut.pieces[0].shape, surfaces[0]);
      expected.remove(2);
      surfaces[1].position.forEach((x, k) => (surfaces[1].position[k] = x + (k % 3 ? 0 : 0.001)));
      expect(seams.update()).toEqual(expected.update());
      for (const [gap, other] of gaps) expect(firstDifference(gap, other)).toBeNull();
    }
  });
});
