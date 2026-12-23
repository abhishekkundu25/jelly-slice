import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { CORES, coreField } from "../src/geometry/core.ts";
import type { MouldId } from "../src/core/types.ts";
import { aboveSurface, findSurface, levelAir } from "../src/liquid/air.ts";
import { thicknessOf } from "../src/liquid/kinds.ts";
import { GAP, Loose, MOST, PARTICLE } from "../src/liquid/loose.ts";
import { pointsIn, SPECK, toWorld, type Pose } from "../src/liquid/pocket.ts";
import { Puddle } from "../src/liquid/puddle.ts";
import { LEVELS } from "../src/liquid/thermostat.ts";
import type { Solid } from "../src/liquid/walls.ts";

const FRAME = 1 / 60, WEIGHT = 50;
const NAMES = ["honey", "cherry", "raspberry"], KINDS = NAMES.map(thicknessOf);
const EACH = NAMES.map((name, kind) => [name, kind] as const);
type Inside = (x: number, y: number, z: number) => boolean;

/** Loose liquid and the table under it. */
class Scene {
  readonly loose = new Loose(KINDS);
  readonly puddle = new Puddle(KINDS);
  constructor(readonly weight: number, readonly solids: Solid[] = []) {}

  /** Fills a part of the box from -1 to 1 along x and z, and from 0 to 2 along y. */
  fill(inside: Inside, kind = 0, speed: readonly [number, number, number] = [0, 0, 0]): this {
    let seed = 7;
    const near = (a: number) => a + 0.2 * GAP * ((seed = (seed * 48271) % 2147483647) / 2147483647);
    for (let x = -1; x < 1; x += GAP)
      for (let y = 0; y < 2; y += GAP)
        for (let z = -1; z < 1; z += GAP) if (inside(x, y, z)) this.loose.add(kind, PARTICLE, near(x), near(y), near(z), ...speed);
    return this;
  }

  run(seconds: number): this {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) {
      this.loose.step(FRAME, this.weight, this.solids, this.puddle);
      this.puddle.update(FRAME);
    }
    return this;
  }

  get volume(): number {
    return this.loose.total + this.puddle.volume;
  }

  get middle(): THREE.Vector3 {
    const { count, place, volume, total } = this.loose, sum = new THREE.Vector3();
    for (let i = 0; i < count; i++) sum.addScaledVector(new THREE.Vector3().fromArray(place, 3 * i), volume[i]! / total);
    return sum;
  }

  /** How fast it goes and how much it spins around its middle, both for a mass of 1. */
  get motion(): { speed: THREE.Vector3; spin: THREE.Vector3 } {
    const { count, volume, total } = this.loose, shot = this.loose.save(), { middle } = this;
    const speed = new THREE.Vector3(), spin = new THREE.Vector3(), v = new THREE.Vector3(), from = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.fromArray(shot, 8 * i + 3).multiplyScalar((2e-3 * volume[i]!) / total);
      speed.add(v);
      spin.add(from.fromArray(this.loose.place, 3 * i).sub(middle).cross(v));
    }
    return { speed, spin };
  }

  /** How much longer it is along x than along z. */
  get length(): number {
    const { count, place } = this.loose, { x, z } = this.middle;
    let along = 0, across = 0;
    for (let i = 0; i < count; i++) (along += (place[3 * i]! - x) ** 2), (across += (place[3 * i + 2]! - z) ** 2);
    return Math.sqrt(along / across);
  }
}

const ball = (radius: number, x = 0, y = 1, z = 0, long = 1): Inside => (a, b, c) => Math.hypot((a - x) / long, b - y, c - z) < radius;

/** A cube that stands still, with a hollow pocket, cut open at a height. */
function cube(cut: number, takes = false): Solid {
  const middle = new THREE.Vector3(0, 0.7, 0), pose: Pose = { place: middle, turn: new THREE.Matrix3(), back: new THREE.Matrix3(), middle };
  const side = { normal: new THREE.Vector3(0, 1, 0), reach: cut };
  const openings = [{ key: 1, points: new Float32Array(3), middle: [0, cut, 0] as const, side }];
  const pocket = { mould: "cube" as const, size: 1, liquid: "honey", points: new Float32Array(3), openings, sides: [side], volume: 0, air: levelAir() };
  return { pocket, pose, last: pose, took: FRAME, reach: 1.5, takes };
}
const inCore: Inside = (x, y, z) => coreField(CORES.cube)(x, y, z) < -0.4 * GAP;

describe("without weight", () => {
  test("a drop keeps its volume and its speed", () => {
    const scene = new Scene(0).fill(ball(0.2, 0, 1, 0, 1.4), 1, [0.3, 0.1, 0]), before = scene.middle, all = scene.volume;
    scene.run(1);
    expect(scene.volume).toBeCloseTo(all, 7);
    expect(scene.middle.sub(before).distanceTo(new THREE.Vector3(0.3, 0.1, 0))).toBeLessThan(0.01);
  });

  test.each(EACH)("a long drop of %s becomes a ball", (_, kind) => {
    const scene = new Scene(0).fill(ball(0.2, 0, 1, 0, 1.8), kind);
    expect(scene.length).toBeGreaterThan(1.6);
    expect(scene.run(3).length).toBeLessThan(1.15);
  });

  test("two drops that touch become one", () => {
    const scene = new Scene(0).fill(ball(0.17, -0.19), 1).fill(ball(0.17, 0.19), 1);
    expect(scene.length).toBeGreaterThan(2);
    expect(scene.run(3).length).toBeLessThan(1.25);
  });

  test("nothing leaves the room or joins the table", () => {
    const scene = new Scene(0).fill(ball(0.12), 2, [4, 3, -4]), all = scene.volume;
    scene.run(12);
    expect(scene.puddle.volume).toBe(0);
    expect(scene.volume).toBeCloseTo(all, 7);
    const { count, place } = scene.loose;
    for (let i = 0; i < 3 * count; i++) expect(Math.abs(place[i]!)).toBeLessThan(6);
  });
});

describe("under weight", () => {
  test.each(EACH)("%s that falls ends up in the puddle, all of it", (_, kind) => {
    const scene = new Scene(WEIGHT).fill(ball(0.2), kind), all = scene.volume;
    for (let i = 0; i < 8; i++) expect(scene.run(0.5).volume).toBeCloseTo(all, 5);
    expect(scene.loose.count).toBe(0);
  });

  test.each(EACH)("%s that flies keeps its spin and only falls, however its thickness shapes it", (_, kind) => {
    for (const radius of [0.18, 0.34]) {
      const scene = new Scene(WEIGHT), long = ball(radius, 0, 3, 0, 1.6);
      // It turns, and one half goes past the other.
      for (let x = -1; x < 1; x += GAP)
        for (let y = 2; y < 4; y += GAP)
          for (let z = -1; z < 1; z += GAP) if (long(x, y, z)) scene.loose.add(kind, PARTICLE, x, y, z, 12 - 4 * y, 4 * x + (x > 0 ? 3 : 0), 0);
      const before = scene.motion, after = scene.run(0.2).motion;
      expect(before.spin.length()).toBeGreaterThan(0.2);
      expect(after.spin.distanceTo(before.spin)).toBeLessThan(0.002);
      expect(after.speed.sub(before.speed).distanceTo(new THREE.Vector3(0, -0.2 * WEIGHT, 0))).toBeLessThan(0.005);
    }
  });

  test("thick liquid runs down a jelly later than thin liquid, and none stays on it", () => {
    const left = EACH.map(([, kind]) => {
      const scene = new Scene(WEIGHT, [cube(2)]).fill((x, y, z) => x > 0.72 && ball(0.2, 0.75, 1.1)(x, y, z), kind);
      return { half: scene.run(0.6).loose.total, end: scene.run(10).loose.count };
    });
    expect(left[0]!.half).toBeGreaterThan(1.2 * left[2]!.half);
    expect(left.map(({ end }) => end)).toEqual([0, 0, 0]);
  });

  test.each(EACH)("%s in an open pocket stays there and comes to rest", (_, kind) => {
    const scene = new Scene(WEIGHT, [cube(0.9)]).fill((x, y, z) => y < 0.7 && inCore(x, y, z), kind), all = scene.loose.total, { loose } = scene;
    expect(loose.count).toBeGreaterThan(1500);
    scene.run(6);
    expect(loose.total).toBeCloseTo(all, 6);
    for (let i = 0; i < loose.count; i++) expect(coreField(CORES.cube)(loose.place[3 * i]!, loose.place[3 * i + 1]!, loose.place[3 * i + 2]!)).toBeLessThan(0.01);
    const then = loose.place.slice(0, 3 * loose.count);
    scene.run(0.5);
    expect(loose.place.slice(0, 3 * loose.count)).toEqual(then);
  });

  test("a pocket with a level takes in what falls into it", () => {
    const scene = new Scene(WEIGHT, [cube(0.9, true)]).fill(ball(0.15, 0, 1.2), 1), all = scene.volume;
    let taken = 0;
    for (let i = 0; i < 120; i++) taken += scene.loose.step(FRAME, WEIGHT, scene.solids, scene.puddle)[0]!;
    expect(taken + scene.volume).toBeCloseTo(all, 6);
    expect(taken).toBeGreaterThan(0.95 * all);
  });
});

test("spreads its volume over a grid", () => {
  const { loose } = new Scene(0).fill(ball(0.2, 0.05, 1)), size = [9, 7, 8] as const, wide = 1.5, cell = 0.08;
  // From x = -0.2 on, so that a part of the liquid lies beyond the grid.
  const found = loose.spread([1 / cell, 0, 0, 0.2 / cell, 0, 1 / cell, 0, -0.8 / cell, 0, 0, 1 / cell, 0.3 / cell], size, wide, 2);
  for (let c = 0; c < found.length; c++) {
    const x = (c % 9) * cell - 0.2, y = (Math.floor(c / 9) % 7) * cell + 0.8, z = Math.floor(c / 63) * cell - 0.3;
    let sum = 0;
    for (let i = 0; i < loose.count; i++) {
      const far = Math.hypot(loose.place[3 * i]! - x, loose.place[3 * i + 1]! - y, loose.place[3 * i + 2]! - z) / cell / wide;
      if (far < 1) sum += 2 * loose.volume[i]! * (1 - far * far) ** 3;
    }
    expect(Math.abs(found[c]! - sum)).toBeLessThan(1e-6);
  }
});

test.each((Object.keys(CORES) as MouldId[]).filter((id) => CORES[id].length > 0))("places for the liquid of a %s are in its pocket, below the level, and nearly as many as wanted", (mould) => {
  const loose = new Loose(KINDS), points = pointsIn(mould), middle = new THREE.Vector3(0.1, 0.5, 0), sides = [{ normal: new THREE.Vector3(1, 0, 0), reach: 0.3 }];
  const mine = Float32Array.from([...points].flatMap((x, i) => (i % 3 === 0 && x < 0.3 ? [x, points[i + 1]!, points[i + 2]!] : [])));
  const pocket = { mould, size: 1, liquid: "honey", points: mine, openings: [], sides, volume: 0.6 * SPECK * (mine.length / 3), air: levelAir() };
  const turn = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationX(0.4)), pose: Pose = { place: new THREE.Vector3(1, 1, 1), turn, back: turn.clone().invert(), middle };
  const surface = findSurface(pocket, pose, new Float32Array(mine.length / 3));
  for (const level of [LEVELS[0]!, LEVELS[2]!]) {
    loose.refine(level);
    const wanted = pocket.volume / (1.2 * loose.particle), found = loose.placesIn(pocket, pose, surface, wanted);
    expect(found.length / 3).toBeGreaterThan((level === LEVELS[0] ? 0.75 : 0.5) * wanted);
    expect(found.length / 3).toBeLessThanOrEqual(wanted);
    for (let i = 0; i < found.length; i += 3) {
      const [x, y, z] = found.subarray(i, i + 3) as unknown as [number, number, number];
      expect(coreField(CORES[mould])(x, y, z)).toBeLessThan(0);
      expect(x).toBeLessThan(0.3);
      expect(aboveSurface(surface, toWorld(pose, x, y, z).sub(pose.place))).toBeLessThan(0);
    }
  }
});

test("a snapshot brings everything back, and what is drawn with it", () => {
  const scene = new Scene(WEIGHT).fill(ball(0.2), 1).run(0.1), { loose } = scene;
  const shot = loose.save(), { count, pairs, total } = loose, place = loose.place.slice(0, 3 * count);
  scene.run(0.5);
  loose.load(shot);
  expect(loose.count).toBe(count);
  expect(loose.total).toBeCloseTo(total, 5);
  expect(Math.abs(loose.pairs / pairs - 1)).toBeLessThan(0.02);
  place.forEach((p, i) => expect(Math.abs(loose.place[i]! - p)).toBeLessThan(1e-3));
});

test("more liquid than a particle holds is split up, and there is an end to it", () => {
  const loose = new Loose(KINDS);
  expect(loose.add(0, 10 * PARTICLE, 0, 1, 0, 0, 0, 0)).toBe(true);
  expect(loose.count).toBe(10);
  expect(loose.total).toBeCloseTo(10 * PARTICLE, 9);
  while (loose.add(0, 100 * PARTICLE, 0, 1, 0, 0, 0, 0));
  expect(loose.count).toBe(MOST);
});
