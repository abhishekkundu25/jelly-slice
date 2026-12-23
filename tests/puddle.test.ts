import { describe, expect, test } from "vitest";
import { thicknessOf } from "../src/liquid/kinds.ts";
import { Puddle, PUDDLE_CELL, PUDDLE_HALF } from "../src/liquid/puddle.ts";
import { LIQUIDS } from "../src/render/index.ts";

const FRAME = 1 / 60;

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
