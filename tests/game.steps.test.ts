import { describe, expect, it } from "vitest";
import type { GameEvent } from "../src/game/contract.ts";
import { createFlatArena } from "../src/game/flat.ts";
import { playerOf } from "../src/game/players.ts";
import { random } from "../src/game/random.ts";
import { createRecords, type Tally } from "../src/game/records.ts";
import { createRules } from "../src/game/rules.ts";
import { reached, STEPS } from "../src/game/steps.ts";

const HALF = { x: 4.05, y: 8.77 }, FRAME = 1 / 60;
const TALLY: Tally = { score: 10, seconds: 9, line: 0, sky: 0, rushes: 0, clean: 0, cut: 0, waves: 0 };

function memory(text: string | null = null) {
  return { get text() { return text; }, read: () => text, write: (next: string) => void (text = next) };
}

/** Plays a round to its end with what is kept in a memory. */
function play(keep: ReturnType<typeof memory>, seed = 1, mode = "main") {
  const rules = createRules(keep), arena = createFlatArena(HALF), player = playerOf("average", random(seed, 7)), told: Extract<GameEvent, { kind: "step" }>[] = [];
  const before = rules.steps;
  rules.start(mode, seed, HALF);
  let heard: readonly GameEvent[] = [], over = false;
  while (!over) {
    const { commands, events } = rules.step(FRAME, heard);
    for (const command of commands) arena.do(command);
    for (const event of events) {
      if (event.kind === "step") told.push(event);
      over ||= event.kind === "round" && event.phase === "over";
    }
    player.play(arena, FRAME);
    heard = arena.step(FRAME);
  }
  return { before, after: rules.steps, told };
}

describe("the small feats", () => {
  it("have names of their own and few words, and get no easier", () => {
    expect(new Set(STEPS.map(({ id }) => id)).size).toBe(STEPS.length);
    for (const { text, needs } of STEPS) {
      expect(text.length).toBeLessThanOrEqual(40);
      expect(Object.keys(needs)).toHaveLength(1);
    }
    const last = new Map<string, number>();
    for (const [name, much] of STEPS.flatMap(({ needs }) => Object.entries(needs))) {
      expect(much).toBeGreaterThan(last.get(name) ?? 0);
      last.set(name, much);
    }
  });

  it("are done whenever they are, but only the one that was next is told in play", () => {
    const keep = memory(), { before, after, told } = play(keep);
    expect(before.next).toBe(STEPS[0]);
    expect(told.length).toBeGreaterThan(2);
    // In their order, as only the next one counts for that.
    const order = told.map(({ id }) => STEPS.findIndex((step) => step.id === id));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(after.fresh.length).toBeGreaterThanOrEqual(told.length);
    expect(after.fresh.map(({ id }) => id)).toEqual(expect.arrayContaining(told.map(({ id }) => id)));
    expect(after.done.filter(Boolean)).toHaveLength(after.fresh.length);
    expect(after.next).toBe(STEPS[after.done.indexOf(false)]);
    // Never again, also after the page was loaded anew.
    const again = play(keep);
    expect(again.before.done).toEqual(after.done);
    for (const { id } of again.after.fresh) expect(after.fresh.some((step) => step.id === id)).toBe(false);
  });

  it("are kept at once, and not only with the round", () => {
    const keep = memory();
    createRecords(keep).addStep("star");
    expect(createRecords(keep).steps).toEqual(["star"]);
  });

  it("count the round of the day when it is over", () => {
    const { after } = play(memory(), 20261223, "daily");
    expect(after.fresh.at(-1)!.id).toBe("day");
  });

  it("take from old records what those prove, and nothing from nonsense", () => {
    const old = createRules(memory(JSON.stringify({ rounds: 30, best: { score: 9000, line: 4, sky: 40, clean: 7 }, days: { 20261201: 800 } }))).steps;
    expect(STEPS.filter((_, i) => old.done[i]).map(({ id }) => id).sort()).toEqual(["clean6", "day", "line2", "line3", "line4", "star"]);
    expect(old.next!.id).toBe("late");
    expect(old.fresh).toEqual([]);
    for (const steps of ["7", "{}", "[1,null,{}]", "\"star\""]) expect(createRules(memory(`{"steps":${steps}}`)).steps.next).toBe(STEPS[0]);
    // A name from a later version is kept for that.
    const keep = memory("{\"steps\":[\"line9\"]}");
    createRecords(keep).add("main", 1, TALLY);
    expect(JSON.parse(keep.text!).steps).toContain("line9");
  });

  it("have an end", () => {
    const keep = memory(JSON.stringify({ steps: STEPS.map(({ id }) => id) }));
    expect(createRules(keep).steps.next).toBeNull();
    expect(reached({ line: 2 }).map(({ id }) => id)).toEqual(["line2"]);
  });
});
