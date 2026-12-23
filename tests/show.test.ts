import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { GameEvent } from "../src/game/contract";
import { Lights } from "../src/render/lights";
import { lookThrough } from "../src/render/eye";
import type { Mood, Sky } from "../src/render/sky";
import { Show } from "../src/show";
import { LIFE, NUMBERS, SAMPLES, Trail } from "../src/show/trail";

const FRAME = 1 / 60;

function open(): { show: Show; mood: Mood; lights: Lights; sparks: () => number } {
  const light = () => ({ at: new THREE.Vector3(), color: new THREE.Color(0) });
  const mood: Mood = {
    clock: 0, heat: 0, calm: 0, bang: 0, gloom: 0, eye: new THREE.Vector2(), push: 0, streak: new THREE.Vector2(), lit: new THREE.Color(0),
    lamps: [light(), light(), light()], breaths: [0, 1, 2].map(() => ({ at: new THREE.Vector2(), reach: 1, color: new THREE.Color(0) })),
  };
  const half = new THREE.Vector2(7, 4.5), lights = new Lights(half, SAMPLES), add = lights.add.bind(lights);
  let many = 0;
  lights.add = (spark) => (many++, add(spark));
  return { show: new Show({ mood, lights, half } as unknown as Sky), mood, lights, sparks: () => many };
}

const cut = { kind: "cut", time: 0, id: 1, stroke: 1, at: { x: 1, y: 1 }, speed: 30, whole: 1, parts: [0.5, 0.5], depth: 1, liquid: "honey", flavour: "lime", hazard: false, spills: true, nick: { x: 1, y: 1 } } satisfies GameEvent;

describe("the trail of the blade", () => {
  test("reaches the finger in the same frame, and is sharp there", () => {
    const trail = new Trail();
    trail.start({ x: 0, y: 0 });
    trail.update(FRAME);
    trail.move({ x: 0.4, y: 0.1 });
    trail.move({ x: 0.9, y: 0.3 });
    expect(trail.update(FRAME)).toBe(SAMPLES);
    expect(trail.points[0]).toBeCloseTo(0.9);
    expect(trail.points[1]).toBeCloseTo(0.3);
    expect(trail.points[2]).toBe(0);
    expect(Math.max(...trail.points.filter((_, i) => i % NUMBERS === 2))).toBeGreaterThan(0.7);
    expect(trail.speed).toBeGreaterThan(10);
  });

  test("goes when the finger rests or leaves", () => {
    for (const leaves of [true, false]) {
      const trail = new Trail();
      trail.start({ x: 0, y: 0 });
      trail.move({ x: 2, y: 0 });
      trail.update(FRAME);
      if (leaves) trail.end();
      let many = SAMPLES;
      for (let time = 0; time < LIFE + 2 * FRAME; time += FRAME) many = trail.update(FRAME);
      expect(many).toBe(0);
      expect(trail.tip === null).toBe(leaves);
    }
  });

  test("never holds a number that is none, whatever the mouse says", () => {
    const trail = new Trail();
    trail.start({ x: 1, y: 1 });
    for (const x of [1, 1, 1.0000001, 9, 9, -9]) {
      trail.move({ x, y: 1 });
      trail.update(0);
      trail.update(FRAME);
      expect(trail.points.every(Number.isFinite)).toBe(true);
    }
  });
});

describe("the eye", () => {
  test("moves without moving anything in the plane of the blade", () => {
    const half = new THREE.Vector2(7, 4.5), camera = new THREE.PerspectiveCamera(28, 7 / 4.5, 0.2, 60);
    const seen = (x: number, y: number, z: number, eye: readonly [number, number, number]) => {
      lookThrough(half, camera, ...eye);
      return new THREE.Vector3(x, y, z).project(camera);
    };
    for (const eye of [[0, 0, 18], [0.5, -0.3, 18], [-0.4, 0.2, 14.8]] as const) {
      const spot = seen(3.5, -4.5, 0, eye);
      expect(spot.x).toBeCloseTo(0.5, 6);
      expect(spot.y).toBeCloseTo(-1, 6);
    }
    expect(seen(0, 0, -10, [0.5, 0, 18]).x).toBeGreaterThan(0.01);
  });

  test("stays where it is for those whom motion makes sick", () => {
    for (const still of [true, false]) {
      const { show, mood } = open();
      show.still = still;
      let far = 0;
      show.hear([{ kind: "ouch", left: 2, at: { x: 0, y: 0 } }, { kind: "rush", phase: "end", seconds: 0, cuts: 0 }], FRAME);
      for (let i = 0; i < 40; i++) {
        show.hear([], FRAME);
        far = Math.max(far, mood.eye.length(), Math.abs(mood.push));
      }
      if (still) expect(far).toBe(0);
      else expect(far).toBeGreaterThan(0.2);
      expect(mood.gloom).toBeGreaterThan(0);
    }
  });
});

describe("what happens becomes light", () => {
  test("a cut shines in its own frame and lights the jelly, and soon that is over", () => {
    const { show, mood, sparks } = open();
    show.hear([cut], FRAME);
    expect(sparks()).toBeGreaterThan(8);
    expect(mood.lamps[1]!.color.r).toBeGreaterThan(0.2);
    for (let i = 0; i < 90; i++) show.hear([], FRAME);
    expect(mood.lamps[1]!.color.r).toBe(0);
    expect(mood.breaths.every(({ color }) => color.r === 0)).toBe(true);
  });

  test("weightless comes slowly, and weight comes back at once", () => {
    const { show, mood } = open();
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) show.hear([], FRAME);
    };
    show.hear([{ kind: "rush", phase: "start", seconds: 5, cuts: 0 }], FRAME);
    run(0.1);
    expect(mood.calm).toBeLessThan(0.5);
    run(1.5);
    expect(mood.calm).toBeGreaterThan(0.95);
    show.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 0 }], FRAME);
    expect(mood.bang).toBeGreaterThan(0.9);
    run(0.25);
    expect(mood.calm).toBeLessThan(0.05);
  });

  test("a new round begins without the gloom of the last one", () => {
    const { show, mood } = open();
    show.hear([{ kind: "ouch", left: 0, at: { x: 0, y: 0 } }], FRAME);
    show.hear([{ kind: "round", phase: "start", score: 0, best: 0 }], FRAME);
    expect(mood.gloom).toBe(0);
  });
});
