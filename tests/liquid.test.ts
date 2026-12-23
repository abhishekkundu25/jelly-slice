import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { Lab, type Piece } from "../src/app/lab.ts";
import { View } from "../src/app/view.ts";
import type { MouldId, Vec3 } from "../src/core/types.ts";
import { CORES, coreField } from "../src/geometry/core.ts";
import { createFilled, createMould } from "../src/geometry/index.ts";
import { aboveSurface } from "../src/liquid/air.ts";
import { MOST } from "../src/liquid/loose.ts";
import { thicknessOf } from "../src/liquid/kinds.ts";
import { pointsIn, SPECK, toWorld } from "../src/liquid/pocket.ts";
import { Puddle, PUDDLE_CELL, PUDDLE_HALF } from "../src/liquid/puddle.ts";
import { DEFAULT_GRAVITY } from "../src/physics/material.ts";
import { FLAVOURS, LIQUIDS } from "../src/render/index.ts";

const FRAME = 1 / 60;
const MOULDS = (Object.keys(CORES) as MouldId[]).filter((id) => CORES[id].length > 0);
const [flavour] = FLAVOURS, [liquid] = LIQUIDS;

/** A filled jelly that has come to rest. */
function filled(mould: MouldId): Lab {
  const silent = new Proxy({}, { get: () => () => {} }) as never;
  const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
  const lab = new Lab(silent, silent, new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas));
  Object.assign(lab.physics.material, { firmness: 0.415, damping: 0.247 });
  lab.fill(liquid!);
  lab.reset(mould, flavour!);
  run(lab, 1.5);
  return lab;
}

function run(lab: Lab, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / FRAME); i++) lab.step(FRAME, false);
}

function only(lab: Lab): Piece {
  expect(lab.pieces.size).toBe(1);
  return [...lab.pieces.values()][0]!;
}

const cut = (lab: Lab, id: number, origin: Vec3, normal: Vec3) => lab.cut(id, { origin, normal, roughness: 0, seed: 1 }, false).map(({ state }) => state.id);
/** Cuts a jelly level and takes the upper part away. Returns the lower one. */
function behead(lab: Lab, height: number): number {
  const [low, high] = cut(lab, only(lab).state.id, [0, height, 0], [0, 1, 0]).sort((a, b) => lab.centre(a).y - lab.centre(b).y);
  lab.remove(high!);
  return low!;
}
/** Cuts a jelly in the middle and pulls the halves away from each other. */
function halve(lab: Lab): number[] {
  const ids = cut(lab, only(lab).state.id, [0, 0.6, 0], [1, 0, 0]);
  for (let i = 0; i < 12; i++) {
    for (const id of ids) lab.push(id, new THREE.Vector3(0.45 * Math.sign(lab.centre(id).x), 0, 0));
    lab.step(FRAME, false);
  }
  return ids;
}
/** Goes on until nothing moves, and tells whether that took less than so many seconds. */
function rests(lab: Lab, seconds: number): boolean {
  for (let i = 0; i < seconds / FRAME && lab.liquids.moves; i++) lab.step(FRAME, false);
  return !lab.liquids.moves;
}
const total = ({ liquids }: Lab, ids: readonly number[]) => ids.reduce((sum, id) => sum + liquids.volumeIn(id), 0);

describe.each(MOULDS)("a filled %s", (mould) => {
  test("looks like a solid one from outside", () => {
    expect(createFilled(mould).surface).toBe(createMould(mould).surface);
  });

  test("has a wall all around the liquid", () => {
    const inside = coreField(CORES[mould]), skin = createFilled(mould).surface.rest;
    for (let i = 0; i < skin.length; i += 3) expect(inside(skin[i]!, skin[i + 1]!, skin[i + 2]!)).toBeGreaterThan(0.05);
  });

  test("keeps all its liquid while it is whole, and comes to rest", () => {
    const { liquids } = filled(mould), all = liquids.volume;
    expect(all).toBeGreaterThan(0.05);
    expect(liquids.loose.count).toBe(0);
    expect(liquids.puddle.volume).toBe(0);
  });

  test("has a round bubble without gravity, and a level again with it", () => {
    const lab = filled(mould), { id } = only(lab).state, points = pointsIn(mould), p = new THREE.Vector3();
    /** What the picture shows as liquid. */
    const shown = () => {
      const { surface, pose } = lab.liquids.viewOf(id)!;
      let wet = 0;
      for (let i = 0; i < points.length; i += 3) if (aboveSurface(surface, toWorld(pose, points[i]!, points[i + 1]!, points[i + 2]!, p).sub(pose.place)) <= 0) wet++;
      return wet * SPECK;
    };
    const bent = () => lab.liquids.viewOf(id)!.surface.curve.slice(0, 3);
    const all = lab.liquids.volume, near = 0.03 * all;
    expect(Math.abs(shown() - all)).toBeLessThan(near);
    lab.physics.gravity = 0;
    run(lab, 3);
    expect(Math.min(...bent())).toBeGreaterThan(0.1);
    expect(Math.abs(shown() - all)).toBeLessThan(near);
    lab.physics.gravity = DEFAULT_GRAVITY;
    expect(rests(lab, 10)).toBe(true);
    expect(Math.max(...bent().map(Math.abs))).toBeLessThan(1e-3);
    expect(Math.abs(shown() - all)).toBeLessThan(near);
    expect(lab.liquids.volume).toBe(all);
  });
});

test("the hidden pour while the game loads leaves nothing behind", () => {
  const shown = new Set<number>(), nothing = () => {};
  let liquids: unknown;
  const stage = new Proxy({}, {
    get: (_, name) => (name === "addBody" ? (id: number) => shown.add(id) : name === "removeBody" ? (id: number) => shown.delete(id) : name === "setLiquids" ? (all: unknown) => (liquids = all) : nothing),
  }) as never;
  const lab = new Lab(stage, new Proxy({}, { get: () => nothing }) as never, {} as never);
  lab.warmUpPour("bear");
  expect(shown.size).toBe(0);
  expect(liquids).toBe(lab.liquids);
  expect(lab.liquids.volume).toBe(0);
  expect([...lab.physics.bodies]).toHaveLength(0);
});

test("without its top it is a cup that stays full", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, cup = behead(lab, 1.05);
  expect(liquids.volumeIn(cup)).toBeGreaterThan(0.97 * all);
  run(lab, 4);
  expect(liquids.volumeIn(cup)).toBeGreaterThan(0.97 * all);
  expect(liquids.moves).toBe(false);
});

test("a cut below the surface shares the liquid, and only what was above it goes", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, [a, b] = cut(lab, only(lab).state.id, [0, 0.6, 0], [0, 1, 0]);
  expect(liquids.volumeIn(a!) + liquids.volumeIn(b!)).toBeCloseTo(all, 6);
  for (const id of [a!, b!]) expect(liquids.volumeIn(id)).toBeGreaterThan(0.3 * all);
});

test("two halves that stay together lose nothing and come to rest", () => {
  const lab = filled("pudding"), { liquids } = lab, all = liquids.volume;
  const ids = cut(lab, only(lab).state.id, [0, 0.4, 0], [1, 0, 0]);
  run(lab, 4);
  expect(ids.reduce((sum, id) => sum + liquids.volumeIn(id), 0)).toBeGreaterThan(0.97 * all);
  expect(liquids.moves).toBe(false);
});

test("two halves that stand apart run out onto the table, and nothing is lost on the way", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume;
  const ids = cut(lab, only(lab).state.id, [0, 0.6, 0], [1, 0, 0]);
  for (const id of ids) {
    const { position } = lab.pieces.get(id)!.state, side = 0.5 * Math.sign(lab.centre(id).x);
    for (let i = 0; i < position.length; i += 3) position[i]! += side;
  }
  run(lab, 0.1);
  expect(liquids.loose.count).toBeGreaterThan(500);
  // The last honey creeps out of the halves slowly.
  for (let i = 0; i < 24; i++) {
    run(lab, 0.5);
    expect(liquids.volume).toBeCloseTo(all, 6);
  }
  expect(total(lab, ids)).toBeLessThan(0.1 * all);
  expect(liquids.puddle.volume).toBeGreaterThan(0.9 * all);
  // A few drops of a thick liquid still hang on the walls.
  expect(liquids.loose.count).toBeLessThan(50);
});

test("two halves that fall on their backs are bowls, and keep what is left in them", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, ids = halve(lab);
  expect(total(lab, ids)).toBeGreaterThan(0.6 * all);
  run(lab, 5);
  const kept = total(lab, ids);
  expect(kept).toBeGreaterThan(0.3 * all);
  expect(kept).toBeLessThan(0.9 * all);
  run(lab, 5);
  expect(total(lab, ids)).toBeCloseTo(kept, 3);
  expect(liquids.volume).toBeCloseTo(all, 6);
  expect(liquids.loose.count).toBeLessThan(20);
});

test("liquid runs down the outside of a solid jelly", () => {
  const lab = filled("cube"), { liquids } = lab;
  lab.fill(null);
  lab.reset("cube", flavour!);
  run(lab, 1.5);
  const top = Math.max(...only(lab).state.position.filter((_, i) => i % 3 === 1));
  for (let i = 0; i < 40; i++) liquids.loose.add(0, 1e-4, 0.1 * Math.sin(i), top + 0.1 + 0.02 * i, 0.1 * Math.cos(i), 0, 0, 0);
  run(lab, 0.5);
  const { count, place } = liquids.loose;
  expect(count).toBeGreaterThan(10);
  // Without a wall it would be on the table by now.
  expect(Math.max(...place.slice(0, 3 * count).filter((_, i) => i % 3 === 1))).toBeGreaterThan(0.9 * top);
});

test("a yank never drives liquid through the wall of its pocket", () => {
  const lab = filled("cube"), { liquids } = lab, cup = behead(lab, 0.75), all = liquids.volume;
  const { position } = lab.pieces.get(cup)!.state;
  for (let i = 0; i < 3; i++) {
    lab.push(cup, new THREE.Vector3(1.5, 0, 0));
    lab.step(FRAME, false);
  }
  run(lab, 0.1);
  expect(liquids.loose.count).toBeGreaterThan(500);
  const within = liquids.volumeIn(cup);
  for (let i = 0; i < position.length; i += 3) position[i]! -= 0.5;
  lab.step(FRAME, false);
  expect(liquids.volumeIn(cup)).toBeGreaterThan(0.97 * within);
  expect(liquids.volume).toBeCloseTo(all, 6);
});

test("with no room for more particles nothing is lost either", () => {
  const lab = filled("cube"), { liquids } = lab, { loose } = liquids;
  while (loose.count < MOST - 900) loose.add(0, 1e-5, 4, 3, 0.001 * loose.count, 0, 0, 0);
  const all = liquids.volume;
  halve(lab);
  expect(liquids.volume).toBeCloseTo(all, 6);
  run(lab, 1);
  expect(liquids.volume).toBeCloseTo(all, 6);
});

test("a cup that is knocked sloshes, and has the same level again", () => {
  const lab = filled("cube"), { liquids } = lab, cup = behead(lab, 0.75), all = liquids.volume;
  for (let i = 0; i < 3; i++) {
    lab.push(cup, new THREE.Vector3(1.5, 0, 0));
    lab.step(FRAME, false);
  }
  run(lab, 0.2);
  expect(liquids.loose.count).toBeGreaterThan(500);
  expect(rests(lab, 10)).toBe(true);
  expect(liquids.loose.count).toBe(0);
  expect(liquids.volume).toBeCloseTo(all, 6);
  expect(liquids.volumeIn(cup)).toBeGreaterThan(0.9 * all);
});

test("a rewind puts the liquid back", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, { id } = only(lab).state;
  halve(lab);
  run(lab, 2);
  expect(liquids.puddle.volume).toBeGreaterThan(0.1 * all);
  while (lab.rewind(FRAME) > 0);
  expect(only(lab).state.id).toBe(id);
  expect(liquids.volumeIn(id)).toBeCloseTo(all, 6);
  expect(liquids.puddle.volume).toBe(0);
  expect(liquids.puddle.chart).toBe(null);
  lab.resume();
  run(lab, 1);
  expect(liquids.volumeIn(id)).toBeCloseTo(all, 6);
});

test("a snapshot from the middle of the pouring holds all of it", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, ids = halve(lab), states = () => [...lab.pieces.values()].map(({ state }) => state);
  const shot = liquids.save(), within = total(lab, ids), { count } = liquids.loose;
  expect(shot.bytes).toBeLessThan(60_000);
  run(lab, 3);
  expect(liquids.loose.count).not.toBe(count);
  liquids.load(shot, states());
  expect(liquids.loose.count).toBe(count);
  expect(liquids.volume).toBeCloseTo(all, 3);
  liquids.load(shot, states());
  expect(liquids.volume).toBeCloseTo(all, 3);
  expect(within).toBeGreaterThan(0);
});

test("a blow throws a part of the liquid out, and all of it comes down", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, { id } = only(lab).state;
  lab.burst(id, 0.4, 1.4);
  expect(liquids.volumeIn(id)).toBeCloseTo(0.6 * all, 6);
  expect(rests(lab, 60)).toBe(true);
  expect(liquids.loose.count).toBe(0);
  expect(liquids.volume).toBeCloseTo(all, 6);
});

test.each([["with", DEFAULT_GRAVITY], ["without", 0]])("%s gravity both sides of a cut pour in the same step, or one would take in what the other lets go", (_, gravity) => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume;
  lab.physics.gravity = gravity;
  const ids = cut(lab, only(lab).state.id, [0, 0.6, 0], [1, 0, 0]);
  for (const id of ids) {
    const { position } = lab.pieces.get(id)!.state, side = 0.4 * Math.sign(lab.centre(id).x);
    for (let i = 0; i < position.length; i += 3) position[i]! += side;
  }
  for (let i = 0; i < 10 && liquids.loose.count === 0; i++) lab.step(FRAME, false);
  expect(liquids.loose.total).toBeCloseTo(all, 6);
  const [a, b] = ids.map((id) => liquids.volumeIn(id) / all);
  expect(Math.abs(a! - b!)).toBeLessThan(0.08);
});

test("without gravity the liquid of two halves floats between them", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume;
  lab.physics.gravity = 0;
  halve(lab);
  run(lab, 2);
  expect(liquids.puddle.volume).toBe(0);
  expect(liquids.loose.total).toBeCloseTo(all, 6);
  lab.physics.gravity = DEFAULT_GRAVITY;
  expect(rests(lab, 60)).toBe(true);
  expect(liquids.volume).toBeCloseTo(all, 6);
}, 30_000);

test("liquid goes with the jelly it is in", () => {
  const lab = filled("cube"), { liquids } = lab, all = liquids.volume, [a, b] = halve(lab);
  lab.remove(a!);
  lab.remove(b!);
  run(lab, 0.1);
  expect(liquids.volume).toBeLessThan(0.6 * all);
});

test("filled jellies stack without falling into each other", () => {
  const lab = filled("cube");
  lab.drop("cube", flavour!);
  run(lab, 1.5);
  const [low, high] = [...lab.pieces.keys()].map((id) => lab.centre(id));
  expect(low!.distanceTo(high!)).toBeGreaterThan(0.8);
  for (const { state } of lab.pieces.values()) expect(state.position.every(Number.isFinite)).toBe(true);
});

describe("a puddle", () => {
  const kinds = LIQUIDS.map(({ id }) => thicknessOf(id));

  test.each(LIQUIDS.map(({ id }, kind) => [id, kind] as const))("of %s spreads, keeps its volume and stops", (_, kind) => {
    const puddle = new Puddle(kinds);
    puddle.add(kind, 0.3, -0.2, 0.2, 0.2);
    const deep = puddle.depthAt(0.3, -0.2);
    for (let i = 0; i < 60 * 60 && puddle.moves; i++) puddle.update(FRAME);
    expect(puddle.moves).toBe(false);
    expect(puddle.depthAt(0.3, -0.2)).toBeLessThan(0.4 * deep);
    expect(puddle.volume).toBeCloseTo(0.2, 4);
  });

  test("spreads as far along the grid as across it", () => {
    const puddle = new Puddle(kinds);
    for (let i = 0; i < 120; i++) puddle.add(0, 0, 0, 0.25 / 120, 0.12), puddle.update(FRAME);
    for (let i = 0; i < 300; i++) puddle.update(FRAME);
    const reach = Array.from({ length: 16 }, (_, k) => {
      let r = 0;
      while (puddle.depthAt(r * Math.cos((Math.PI * k) / 8), r * Math.sin((Math.PI * k) / 8)) > 0.01) r += 0.01;
      return r;
    });
    expect(Math.min(...reach)).toBeGreaterThan(0.85 * Math.max(...reach));
  });

  test("goes around a jelly, not into it", () => {
    const puddle = new Puddle(kinds), wall: number[] = [];
    for (let z = -3; z < 3; z += 0.03) for (let x = 0.5; x < 0.8; x += 0.03) wall.push(x, 0, z);
    puddle.block(Float32Array.from(wall));
    puddle.add(2, 0, 0, 0.3, 0.2);
    for (let i = 0; i < 300; i++) puddle.update(FRAME);
    expect(puddle.depthAt(0.4, 0)).toBeGreaterThan(0.01);
    expect(puddle.depthAt(0.65, 0)).toBe(0);
    expect(puddle.depthAt(1, 0)).toBe(0);
  });

  test("has a chart that is smooth, holds all of it and stays as it is while nobody would see a change", () => {
    const puddle = new Puddle(kinds);
    puddle.add(0, 1, 2, 0.1, 0.2);
    puddle.add(1, 1.3, 2, 0.05, 0.2);
    for (let i = 0; i < 60; i++) puddle.update(FRAME);
    puddle.show();
    const { version } = puddle, { cells, wide, x0, z0, top, tiles } = puddle.chart!;
    expect(cells.reduce((sum, depth) => sum + depth, 0) * PUDDLE_CELL ** 2).toBeCloseTo(0.15, 5);
    const at = Math.floor((1 + PUDDLE_HALF) / PUDDLE_CELL) - x0 + wide * (Math.floor((2 + PUDDLE_HALF) / PUDDLE_CELL) - z0);
    expect(cells[4 * at]! + cells[4 * at + 1]!).toBeCloseTo(puddle.depthAt(1, 2), 2);
    expect(top).toBeGreaterThan(puddle.depthAt(1, 2));
    expect(tiles.length).toBeGreaterThan(0);
    puddle.show();
    expect(puddle.version).toBe(version);
    let shown = 0, steps = 0;
    for (; puddle.moves; steps++) {
      const before = puddle.version;
      puddle.update(FRAME);
      puddle.show();
      shown += puddle.version - before;
    }
    expect(shown).toBeGreaterThan(5);
    expect(shown).toBeLessThan(0.4 * steps);
    puddle.clear();
    puddle.show();
    expect(puddle.chart).toBe(null);
  });

  test("is lifted by loose liquid that touches it", () => {
    const puddle = new Puddle(kinds), middle = () => Math.max(...puddle.chart!.cells);
    puddle.add(0, 0, 0, 0.1, 0.3);
    for (let i = 0; i < 60; i++) puddle.update(FRAME);
    puddle.show();
    const flat = middle(), drop = (y: number) => ({ count: 1, place: Float32Array.of(0, y, 0), volume: Float32Array.of(0.001), kind: Uint8Array.of(0) });
    puddle.show(drop(1));
    expect(middle()).toBe(flat);
    puddle.show(drop(0.05));
    expect(middle()).toBeGreaterThan(flat + 0.005);
  });

  test("comes back from a snapshot", () => {
    const puddle = new Puddle(kinds);
    puddle.add(0, 0, 0, 0.1, 0.2);
    puddle.add(2, 0.3, 0, 0.05, 0.2);
    const shot = puddle.save(), { depths } = shot;
    expect(shot.kinds).toEqual([0, 2]);
    for (let i = 0; i < 60; i++) puddle.update(FRAME);
    puddle.add(1, 1, 1, 0.1, 0.2);
    puddle.load(shot);
    puddle.version++;
    expect(puddle.save()).toMatchObject({ kinds: [0, 2], depths });
    expect(puddle.volume).toBeCloseTo(0.15, 5);
    expect(puddle.depthAt(1, 1)).toBe(0);
  });
});
