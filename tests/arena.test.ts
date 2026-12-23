import { describe, expect, test } from "vitest";
import type { GameEvent, Spot, Toss } from "../src/game/contract.ts";
import { JellyArena, type Scene } from "../src/arena/index.ts";
import { EYE } from "../src/arena/feel.ts";

const FRAME = 1 / 60;
const nobody: Scene = { addBody() {}, updateBody() {}, removeBody() {}, setLiquids() {} };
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
  const arena = new JellyArena(nobody);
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
    const arena = new JellyArena(nobody), peak = { x: 2, y: 2 };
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
    const arena = new JellyArena(nobody);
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
