import { describe, expect, test } from "vitest";
import type { GameEvent, Spot, Toss } from "../src/game/contract.ts";
import { JellyArena, type Scene } from "../src/arena/index.ts";
import { EYE } from "../src/arena/feel.ts";

const FRAME = 1 / 60;
const nobody: Scene = { addBody() {}, updateBody() {}, removeBody() {}, setLiquids() {} };
function arenaOf(): JellyArena {
  const arena = new JellyArena(nobody);
  arena.cutTime = Infinity;
  return arena;
}
const toss = (id: number, more: Partial<Toss> = {}): Toss => ({
  id, mould: "cube", flavour: "lime", liquid: null, size: 1, from: { x: 0, y: -6 }, peak: { x: 0, y: 1.5 }, spin: 0.3, hazard: false, delay: 0, ...more,
});

function play(arena: JellyArena, seconds: number, step = FRAME): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < seconds - 1e-9; t += step) events.push(...arena.step(step));
  return events;
}
/** An arena with one jelly at the top of its way. */
function hanging(more: Partial<Toss> = {}): JellyArena {
  const arena = arenaOf();
  arena.do({ kind: "toss", toss: toss(1, more) });
  while (![...arena.pieces.values()].some(({ state: { drift, middle } }) => drift[1] <= 0 && middle[1] > 0)) arena.step(FRAME);
  return arena;
}
const kinds = (events: readonly GameEvent[]) => events.filter(({ kind }) => kind !== "blade" && kind !== "stroke").map(({ kind }) => kind);
const middleOf = (arena: JellyArena): Spot => {
  const [x, y, z] = [...arena.pieces.values()][0]!.state.middle;
  return { x: (x * EYE) / (EYE - z), y: (y * EYE) / (EYE - z) };
};

describe("a toss", () => {
  test.each([FRAME, 1 / 120, 1 / 37])("goes through its peak with frames of %f s", (step) => {
    const arena = arenaOf(), peak = { x: 2, y: 2 };
    arena.do({ kind: "toss", toss: toss(1, { from: { x: -3, y: -6 }, peak }) });
    let top = { x: 0, y: -Infinity };
    for (let t = 0; t < 2; t += step) {
      arena.step(step);
      if (arena.pieces.size > 0 && middleOf(arena).y > top.y) top = middleOf(arena);
    }
    expect(top.y).toBeCloseTo(peak.y, 1);
    expect(top.x).toBeCloseTo(peak.x, 0);
  });

  test("waits for its delay, and is lost when it has fallen out of the picture", () => {
    const arena = arenaOf();
    arena.do({ kind: "toss", toss: toss(7, { delay: 0.5, hazard: true }) });
    expect(play(arena, 0.45)).toEqual([]);
    const events = play(arena, 4);
    expect(kinds(events)).toEqual(["tossed", "lost"]);
    expect(events[0]).toMatchObject({ id: 7, size: 1, hazard: true, at: { x: 0, y: -6 } });
    expect(events[1]).toMatchObject({ id: 7, wasCut: false, hazard: true });
    expect(arena.pieces.size).toBe(0);
  });
});

describe("a stroke", () => {
  test("cuts in the frame that follows it", () => {
    const arena = hanging();
    arena.stroke("start", { x: -4, y: 1.5 });
    arena.stroke("move", { x: 4, y: 1.6 });
    const [cut] = arena.step(FRAME).filter(({ kind }) => kind === "cut");
    expect(cut).toMatchObject({ id: 1, depth: 1, whole: 1, stroke: 1 });
    if (cut?.kind !== "cut") throw new Error();
    expect(cut.parts[0] + cut.parts[1]).toBeCloseTo(1, 2);
    expect(Math.min(...cut.parts)).toBeGreaterThan(0.1);
    expect(arena.pieces.size).toBe(2);
  });

  test("clears for a new round", () => {
    const arena = hanging({ liquid: "honey" });
    arena.do({ kind: "clear" });
    expect(play(arena, 1)).toEqual([]);
    expect(arena.pieces.size).toBe(0);
    expect(arena.liquids.volume).toBe(0);
  });
});

const MOULDS = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel"] as const;
const LIQUIDS = ["honey", "cherry", "raspberry", null] as const;

function randomOf(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** Somebody who tosses and swipes without end. */
function* swiper(arena: JellyArena, seed: number, seconds: number): Iterable<{ readonly time: number; readonly events: readonly GameEvent[] }> {
  const random = randomOf(seed), pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!, { half } = arena;
  let id = 1, down = false, at: Spot = { x: 0, y: 0 }, way: Spot = { x: 0, y: 0 };
  for (let time = 0; time < seconds; time += FRAME) {
    if (random() < 0.04) {
      const x = (random() - 0.5) * 1.6 * half.x;
      arena.do({ kind: "toss", toss: { id: id++, mould: pick(MOULDS), flavour: "lime", liquid: pick(LIQUIDS), size: 0.6 + 0.7 * random(), from: { x, y: -half.y - 1.6 }, peak: { x: x * (random() - 0.2), y: half.y * (0.9 * random() - 0.1) }, spin: random(), hazard: random() < 0.1, delay: random() } });
    }
    if (random() < 0.004) arena.do({ kind: "gravity", on: random() < 0.6 });
    if (random() < 0.004) arena.do({ kind: "time", pace: pick([1, 1, 0.3, 0.05]), over: random() });
    if (!down && random() < 0.12) {
      at = { x: (random() - 0.5) * 2 * half.x, y: (random() - 0.5) * 2 * half.y };
      arena.stroke("start", at);
      down = true;
    }
    if (down) {
      for (let k = Math.floor(3 * random()); k > 0; k--) {
        if (random() < 0.2) way = { x: 3 * (random() - 0.5), y: 3 * (random() - 0.5) };
        at = { x: at.x + way.x, y: at.y + way.y };
        if (Math.abs(at.x) > half.x) way = { x: -way.x, y: way.y };
        if (Math.abs(at.y) > half.y) way = { x: way.x, y: -way.y };
        arena.stroke("move", at);
      }
      if (random() < 0.05) {
        arena.stroke("end", at);
        down = false;
      }
    }
    yield { time, events: arena.step(FRAME * (0.5 + random())) };
  }
}

describe("a long game", () => {
  test.each([1, 2, 3])("stays sound, seed %i", (seed) => {
    const arena = arenaOf(), alive = new Set<number>();
    let cuts = 0;
    for (const { events } of swiper(arena, seed, 40)) {
      for (const event of events) {
        if (event.kind === "tossed") alive.add(event.id);
        if (event.kind === "lost") expect(alive.delete(event.id)).toBe(true);
        if (event.kind !== "cut") continue;
        cuts++;
        expect(alive.has(event.id)).toBe(true);
        expect(event.parts[0] + event.parts[1]).toBeCloseTo(event.whole, 1);
      }
      for (const { state, share } of arena.pieces.values()) {
        expect(state.position.every(Number.isFinite)).toBe(true);
        expect(state.reach).toBeLessThan(4);
        expect(share).toBeLessThanOrEqual(1);
      }
      expect(Number.isFinite(arena.liquids.volume)).toBe(true);
    }
    expect(cuts).toBeGreaterThan(30);
  }, 60_000);
});
