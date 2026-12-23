import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createHand } from "../src/app/hand.ts";
import { Lab, type Piece } from "../src/app/lab.ts";
import type { Bench, Tool } from "../src/app/tool.ts";
import { createPoke } from "../src/app/poke.ts";
import { createSwipe } from "../src/app/swipe.ts";
import { View } from "../src/app/view.ts";
import type { MouldId } from "../src/core/types.ts";
import { FLAVOURS } from "../src/render/index.ts";

const FRAME = 1 / 60;
const WIDTH = 1440, HEIGHT = 900;
/** Milliseconds that the frames have taken, so that a swipe has the speed it would have in the app. */
let clock = 0;
beforeEach(() => void vi.spyOn(performance, "now").mockImplementation(() => clock));
afterEach(() => vi.restoreAllMocks());

type Point = readonly [x: number, y: number];

/** The app without picture and sound, played with a pointer whose origin is the middle of the window. */
class Play {
  readonly lab: Lab;
  private readonly view: View;
  readonly bench: Bench;

  constructor(mould: MouldId) {
    const silent = new Proxy({}, { get: () => () => {} }) as never;
    const canvas = { clientWidth: WIDTH, clientHeight: HEIGHT, getBoundingClientRect: () => ({ left: 0, bottom: HEIGHT }) } as HTMLCanvasElement;
    this.view = new View(new THREE.PerspectiveCamera(28, WIDTH / HEIGHT, 0.1, 100), canvas);
    this.lab = new Lab(silent, silent, this.view);
    this.bench = { lab: this.lab, view: this.view, stage: silent, audio: silent };
    Object.assign(this.lab.physics.material, { firmness: 0.415, damping: 0.247 });
    this.lab.reset(mould, Object.values(FLAVOURS)[0]!);
    this.wait(2);
  }

  wait(seconds: number, tool?: Tool, at?: Point): void {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) this.frame(tool, at);
  }

  /** Presses at `from`, moves to `to` and, unless told to `hold`, lifts. Returns the tool. */
  swipe(create: (bench: Bench) => Tool, from: Point, to: Point, seconds: number, hold = false): Tool {
    const tool = create(this.bench);
    tool.press(pixels(from));
    const frames = Math.round(seconds / FRAME);
    for (let i = 1; i <= frames; i++) {
      const at: Point = [from[0] + ((to[0] - from[0]) * i) / frames, from[1] + ((to[1] - from[1]) * i) / frames];
      tool.drag(pixels(at));
      this.frame(tool, at);
    }
    if (!hold) tool.lift();
    return tool;
  }

  get pieces(): Piece[] {
    return [...this.lab.pieces.values()].sort((a, b) => b.size - a.size);
  }

  private frame(tool?: Tool, at?: Point): void {
    clock += 1000 * FRAME;
    tool?.update(FRAME, at ? pixels(at) : null);
    this.lab.physics.tools = tool?.colliders ?? [];
    this.lab.step(FRAME, true);
    tool?.expect?.();
  }
}

const pixels = ([x, y]: Point) => ({ x: WIDTH / 2 + x, y: HEIGHT / 2 + y });

function bottom(piece: Piece): number {
  return piece.surface.position.reduce((low, y, i) => (i % 3 === 1 ? Math.min(low, y) : low), Infinity);
}

/** Mean position of the cut faces, less the parts above `top`. */
function cutFace({ state, surface }: Piece, top: number): THREE.Vector3 {
  const sum = new THREE.Vector3();
  let count = 0;
  state.shape.surface.kind.forEach((kind, v) => {
    if (kind !== 1 || surface.position[3 * v + 1]! > top) return;
    sum.add(new THREE.Vector3().fromArray(surface.position, 3 * v));
    count++;
  });
  return sum.divideScalar(count);
}

describe("dropping", () => {
  test.each(["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel"] as MouldId[])("a second %s lands on the first", (mould) => {
    const play = new Play(mould);
    const flavour = Object.values(FLAVOURS)[0]!;
    const height = (piece: Piece) => piece.surface.position.reduce((top, y, i) => (i % 3 === 1 ? Math.max(top, y) : top), 0);
    const alone = height(play.pieces[0]!);
    let deepest = 1;
    for (let round = 0; round < 4; round++) {
      play.lab.reset(mould, flavour);
      play.wait(1.5);
      play.lab.drop(mould, flavour);
      for (let i = 0; i < 40; i++) {
        play.wait(FRAME);
        const [a, b] = [...play.lab.pieces.keys()].map((id) => play.lab.centre(id));
        // Two solid jellies of this size can never have their centres this close.
        deepest = Math.min(deepest, a!.distanceTo(b!) / alone);
      }
    }
    expect(deepest).toBeGreaterThan(0.35);
  });
});

describe("pulling", () => {
  test.each(["pudding", "cube", "star"] as const)("a slow pull lifts the whole %s", (mould) => {
    const play = new Play(mould);
    const hand = play.swipe(createHand, [0, -120], [0, -440], 3, true);
    play.wait(1, hand, [0, -440]);
    expect(play.pieces).toHaveLength(1);
    expect(bottom(play.pieces[0]!)).toBeGreaterThan(0.15);
  });

  test.each(["pudding", "cube", "star"] as const)("a fast pull tears a chunk off the %s near the hand", (mould) => {
    const play = new Play(mould);
    play.swipe(createHand, [60, -60], [520, -330], 0.5, true);
    expect(play.pieces).toHaveLength(2);
    const [rest, chunk] = play.pieces as [Piece, Piece];
    expect(chunk.size).toBeLessThan(0.3);
    expect(bottom(rest)).toBeLessThan(0.02);
    expect(bottom(chunk)).toBeGreaterThan(0.3);
  });
});

test("the halves of a cut pudding stand apart", () => {
  const play = new Play("pudding");
  const slicer = play.swipe(createSwipe, [0, -230], [0, 260], 1);
  play.wait(3, slicer);
  expect(play.pieces).toHaveLength(2);
  expect(play.lab.physics.weldCount).toBe(0);
  const [a, b] = play.pieces as [Piece, Piece];
  for (const top of [0.25, 9]) {
    const gap = Math.abs(cutFace(a, top).x - cutFace(b, top).x);
    expect(gap).toBeGreaterThan(0.07);
    expect(gap).toBeLessThan(0.25);
  }
});

test("a quick swipe through the jelly leaves nothing joined", () => {
  const play = new Play("cube");
  const slicer = play.swipe(createSwipe, [40, -230], [40, 260], 0.25);
  play.wait(2, slicer);
  expect(play.pieces).toHaveLength(2);
  expect(play.lab.physics.weldCount).toBe(0);
});

/** Presses, goes through all `points` at `step` pixels per frame, and lifts. */
function draw(play: Play, points: readonly Point[], step: number): void {
  const tool = createSwipe(play.bench);
  tool.press(pixels(points[0]!));
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const frames = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
    for (let f = 1; f <= frames; f++) {
      const at: Point = [a[0] + ((b[0] - a[0]) * f) / frames, a[1] + ((b[1] - a[1]) * f) / frames];
      tool.drag(pixels(at));
      play.wait(FRAME, tool, at);
    }
  }
  tool.lift();
  play.wait(1.5, tool);
}

describe("one swipe", () => {
  test.each([6, 40, 2000])("cuts once, however it wanders, at %i pixels per frame", (step) => {
    const play = new Play("pudding");
    draw(play, [[-420, -40], [420, -20], [-420, 60], [0, -300], [40, 300]], step);
    expect(play.pieces).toHaveLength(2);
  });

  test("cuts everything it crosses", () => {
    const play = new Play("pudding");
    draw(play, [[0, -300], [0, 300]], 40);
    draw(play, [[-420, 0], [420, 0]], 40);
    expect(play.pieces).toHaveLength(4);
  });

  test("may start in the jelly or end in it, but a dab is no swipe", () => {
    for (const [points, pieces] of [[[[0, 0], [20, 300]], 2], [[[0, -300], [0, 90]], 2], [[[0, 0], [12, 4]], 1], [[[0, -300], [0, -120]], 1]] as [Point[], number][]) {
      const play = new Play("pudding");
      draw(play, points, 6);
      expect(play.pieces, JSON.stringify(points)).toHaveLength(pieces);
    }
  });

  test("cuts while the pointer is still in the jelly", () => {
    const play = new Play("pudding");
    const tool = createSwipe(play.bench);
    tool.press(pixels([0, -300]));
    let y = -300;
    for (; play.pieces.length === 1 && y < 300; y += 40) {
      tool.drag(pixels([0, y]));
      play.wait(FRAME, tool, [0, y]);
    }
    expect(y).toBeLessThan(60);
  });

  test("leaves crumbs alone", () => {
    const play = new Play("pudding");
    for (let i = 0; i < 9; i++) for (const x of [-120, 0, 120]) draw(play, [[x, -300], [x + 9 * i, 300]], 60);
    expect(Math.min(...play.pieces.map((piece) => piece.size))).toBeGreaterThan(0.001);
    expect(play.pieces.length).toBeLessThan(30);
  }, 20_000);

  test("cuts level from left to right and leaves the top on", () => {
    const play = new Play("cube");
    draw(play, [[-420, 0], [420, 0]], 40);
    expect(play.pieces).toHaveLength(2);
    const [lower, upper] = play.pieces.map(bottom).sort((a, b) => a - b) as [number, number];
    expect(lower).toBeLessThan(0.03);
    expect(upper).toBeGreaterThan(0.3);
  });
});

test("the shortest tap still pokes a dent that springs back", () => {
  const play = new Play("pudding");
  const poke = createPoke(play.bench);
  const [{ state }] = play.pieces as [Piece];
  const before = state.position.slice();
  const furthest = () => state.position.reduce((most, x, i) => Math.max(most, Math.abs(x - before[i]!)), 0);
  poke.press(pixels([0, -20]));
  poke.lift();
  let deepest = 0;
  for (let i = 0; i < 20; i++) {
    play.wait(FRAME, poke);
    deepest = Math.max(deepest, furthest());
  }
  expect(deepest).toBeGreaterThan(0.2);
  play.wait(3, poke);
  expect(poke.colliders).toHaveLength(0);
  expect(furthest()).toBeLessThan(0.06);
});
