import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { GameEvent } from "../src/game/contract";
import { Lights, Spark } from "../src/render/lights";
import { lookThrough } from "../src/render/eye";
import type { Landing, Mood, Sky } from "../src/render/sky";
import { Show } from "../src/show";
import { LIFE, NUMBERS, SAMPLES, Trail } from "../src/show/trail";

const FRAME = 1 / 60;

function open(wake: (id: number) => void = () => {}): { landings: Landing[]; show: Show; mood: Mood; lights: Lights; sparks: () => number } {
  const light = () => ({ at: new THREE.Vector3(), color: new THREE.Color(0) });
  const mood: Mood = {
    clock: 0, plunge: false, hold: 0, beat: 0, gold: 0, blows: [0, 1].map(() => new THREE.Vector4(0, 0, 0, 0)), heat: 0, calm: 0, bang: 0, gloom: 0, eye: new THREE.Vector2(), push: 0, streak: new THREE.Vector2(), lit: new THREE.Color(0),
    lamps: [light(), light(), light()], breaths: [0, 1, 2].map(() => ({ at: new THREE.Vector2(), reach: 1, color: new THREE.Color(0) })),
  };
  const half = new THREE.Vector2(7, 4.5), lights = new Lights(half, SAMPLES), add = lights.add.bind(lights);
  const landings: Landing[] = [];
  let many = 0;
  lights.add = (spark) => (many++, add(spark));
  return { landings, show: new Show({ mood, lights, half, landings, wake } as unknown as Sky), mood, lights, sparks: () => many };
}

const cut = { kind: "cut", time: 0, id: 1, stroke: 1, at: { x: 1, y: 1 }, speed: 30, whole: 1, parts: [0.5, 0.5], depth: 1, liquid: "honey", flavour: "lime", hazard: false, spills: true, nick: { x: 1, y: 1 } } satisfies GameEvent;

describe("a burr", () => {
  test("is woken when the rules say that it counts, and not before", () => {
    const woken: number[] = [], { show } = open((id) => woken.push(id));
    show.hear([{ kind: "tossed", time: 0, id: 7 } as GameEvent], 0);
    expect(woken).toEqual([]);
    show.hear([{ kind: "awake", id: 7, at: { x: 0, y: 0 } }], 0);
    expect(woken).toEqual([7]);
  });
});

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

  test("light makes room for what hangs in the cut, but the tip stays", () => {
    const lengths = [false, true].map((cuts) => {
      const trail = new Trail();
      trail.start({ x: 0, y: 0 });
      for (let i = 1; i <= 12; i++) {
        trail.move({ x: 0.3 * i, y: 0 });
        if (cuts && i === 6) trail.clear();
        trail.update(FRAME);
      }
      expect(trail.points[0]).toBeCloseTo(3.6);
      return trail.points[0]! - trail.points[NUMBERS * (SAMPLES - 1)]!;
    });
    expect(lengths[1]!).toBeLessThan(0.6 * lengths[0]!);
  });

  test("a clean cut has gold at both ends, and a graze is led to by one bow instead of a second line", () => {
    const kinds = (event: GameEvent) => {
      const { show, lights } = open(), seen: number[] = [], add = lights.add.bind(lights);
      lights.add = (spark) => (seen.push(spark.kind), add(spark));
      show.hear([event], FRAME);
      return (kind: number) => seen.filter((one) => one === kind).length;
    };
    const clean = kinds(cut), rough = kinds({ ...cut, parts: [0.8, 0.2] }), graze = kinds({ ...cut, parts: [0.95, 0.05], nick: { x: 1, y: 0.4 }, spills: false });
    expect([clean(Spark.Star), clean(Spark.Flash), clean(Spark.Arc)]).toEqual([2, 1, 0]);
    expect(rough(Spark.Star)).toBe(0);
    expect([graze(Spark.Flash), graze(Spark.Arc)]).toEqual([0, 1]);
  });

  test("a jelly feels the blade in the frame in which it comes, unless that cuts it", () => {
    const touch = { kind: "touch", time: 0, id: 1, at: { x: 1, y: 1 }, speed: 6 } satisfies GameEvent, { show, mood } = open(), other = open();
    show.hear([touch], FRAME);
    expect(mood.lamps[2]!.color.r).toBeGreaterThan(0.1);
    other.show.hear([touch, cut], FRAME);
    expect(other.mood.lamps[2]!.color.r).toBe(0);
  });

  test("a new round begins without the gloom of the last one", () => {
    const { show, mood } = open();
    show.hear([{ kind: "ouch", left: 0, at: { x: 0, y: 0 } }], FRAME);
    show.hear([{ kind: "round", phase: "start", score: 0, best: 0 }], FRAME);
    expect(mood.gloom).toBe(0);
  });
});

describe("the world below", () => {
  test("shines where pieces come down, and is dark again soon", () => {
    const { show, mood, landings } = open();
    show.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 20 }], FRAME);
    expect(mood.plunge).toBe(true);
    landings.push({ x: 2, y: -3.5, reach: 0.8, flavour: "strawberry" });
    show.hear([], FRAME);
    expect(landings).toEqual([]);
    const lit = () => mood.blows.reduce((sum, { y, z, w }) => sum + y + z + w, 0);
    expect(lit()).toBeGreaterThan(0.3);
    for (let i = 0; i < 90; i++) show.hear([], FRAME);
    expect(lit()).toBeLessThan(0.02);
    expect(mood.plunge).toBe(false);
  });

  test("beats only with the last heart, and is gold once where the best round has ended", () => {
    const { show, mood } = open();
    show.record = 1;
    show.hear([{ kind: "round", phase: "start", score: 0, best: 0 }], FRAME);
    const most = { beat: 0, gold: 0 };
    let flashes = 0;
    const run = (seconds: number) => {
      Object.assign(most, { beat: 0, gold: 0 });
      for (let i = 0; i < 60 * seconds; i++) {
        const before = mood.gold;
        show.hear([], FRAME);
        if (mood.gold > before) flashes++;
        most.beat = Math.max(most.beat, mood.beat), most.gold = Math.max(most.gold, mood.gold);
      }
    };
    run(0.9);
    expect(most).toEqual({ beat: 0, gold: 0 });
    show.hear([{ kind: "miss", left: 1, at: { x: 0, y: -4 } }], FRAME);
    run(4);
    expect(most.beat).toBeGreaterThan(0.3);
    expect(flashes).toBe(1);
    show.hear([{ kind: "heart", left: 2, at: { x: 0, y: 0 } }], FRAME);
    run(0.5);
    run(2);
    expect(most.beat).toBeLessThan(0.01);
  });

  test("the star has a beam for each jelly that it would catch, up to five", () => {
    const { show, mood } = open(), at = { x: 0, y: 0 };
    show.hear([{ kind: "hold", count: 7, at }], FRAME);
    for (let i = 0; i < 60; i++) show.hear([], FRAME);
    expect(mood.hold).toBeCloseTo(5, 1);
    show.hear([{ kind: "rush", phase: "start", seconds: 6, cuts: 0 }], FRAME);
    for (let i = 0; i < 60; i++) show.hear([], FRAME);
    expect(mood.hold).toBeLessThan(0.05);
  });
});
