import { expect, it, vi } from "vitest";
import type { GameEvent } from "../game/contract";
import type { Output } from "./mix";
import { Score } from "./score";
import { mix, pulse } from "./tuning";

function setup(seed = 13) {
  const out = {
    play: vi.fn<Output["play"]>(), blade: vi.fn(), duck: vi.fn(), float: vi.fn(), quiet: vi.fn(),
  };
  const score = new Score(out, seed);
  return { score, out, notes: () => out.play.mock.calls.filter(([kind]) => kind === "note" || kind === "ring") };
}

const at = { x: -0.8, y: 1 };
const start = { kind: "round", phase: "start", score: 0, best: 42 } as const;
const cut = (time: number, stroke: number) => ({
  kind: "cut", time, id: 2, stroke, at, speed: 12, whole: 0.5, parts: [0.2, 0.3],
  depth: 2, liquid: "cherry", flavour: "", hazard: false, spills: true, nick: at,
} as const);

it("puts the snap at the hand and only moves the note within five ms", () => {
  const { score, out, notes } = setup();
  const beat = 60 / pulse.bpm;
  score.hear([start], 0);
  score.hear([cut(0, 1)], beat - 0.004);
  score.hear([cut(1, 2)], 2 * beat - 0.006);
  expect(out.play.mock.calls.find(([name]) => name === "cherry")![1]).toBe(beat - 0.004);
  expect(notes().map(n => n[1])).toEqual([beat, 2 * beat - 0.006]);
});

it("climbs across strokes and throughout one long swipe, then starts over", () => {
  const { score, notes } = setup();
  const times = [0, 0.1, 0.23, 1.5, 1.53, 1.56, 1.8, 2.1, 3.5];
  times.forEach((time, i) => score.hear([cut(time, i < 2 || i === 8 ? i : 2)], time));
  const pitches = notes().map(n => n[3]);
  expect(pitches).toHaveLength(9);
  for (let i = 1; i < 8; i++) expect(pitches[i]).toBeGreaterThan(pitches[i - 1]);
  expect(pitches[8]).toBe(pitches[0]);
});

it("makes hazards audible before contact, then withholds the reward", () => {
  const { score, out, notes } = setup();
  score.hear([{ kind: "tossed", time: 0, id: 2, at, size: 1, hazard: true }], 0);
  expect(out.play.mock.calls[0][0]).toBe("warning");
  score.hear([{ ...cut(1, 1), hazard: true }, { kind: "ouch", at, left: 2 }], 1);
  expect(notes()).toHaveLength(0);
  expect(out.duck).toHaveBeenCalledWith(1, true);
});

it("trades the bass for sustained tones and lands with gravity", () => {
  const { score, out, notes } = setup();
  score.hear([start, { kind: "rush", phase: "start", seconds: 2, cuts: 0 }], 0);
  score.hear([cut(0.1, 1)], 0.1);
  for (let i = 7; i < 120; i++) score.hear([], i / 60);
  expect(out.play.mock.calls.some(([kind]) => kind === "bass" || kind === "kick")).toBe(false);
  expect(notes()[0][0]).toBe("ring");
  score.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 0 }], 2);
  expect(out.float.mock.calls).toEqual([[0, true], [2, false]]);
  expect(out.play.mock.calls.some(([kind]) => kind === "fall")).toBe(true);
});

it("plays a record fanfare even when best is already updated, never on a tie", () => {
  for (const total of [42, 43]) {
    const { score, notes } = setup();
    score.hear([start], 0);
    score.hear([{ kind: "round", phase: "over", score: total, best: total }], 2);
    expect(notes().length).toBe((total > start.best ? pulse.best : pulse.over).length);
  }
});

it("varies phrases deterministically and leaves space after a stall", () => {
  function storm(seed: number) {
    const { score, out } = setup(seed);
    const events: GameEvent[] = [start, { kind: "heat", level: 1 }];
    score.hear(events, 0);
    for (let i = 1; i < 1200; i++) score.hear([], i / 60);
    const n = out.play.mock.calls.length;
    score.hear([], 45);
    expect(out.play.mock.calls.length - n).toBeLessThan(9);
    expect(out.play.mock.calls.filter(([k]) => k === "hat").length).toBeGreaterThan(20);
    return out.play.mock.calls;
  }
  expect(storm(4)).toEqual(storm(4));
  expect(storm(4)).not.toEqual(storm(1));
});

it("keeps the last cuts quieter in a pileup and the pitch in range", () => {
  const { score, out, notes } = setup();
  score.hear(Array.from({ length: 30 }, () => cut(1, 4)), 1);
  const snaps = out.play.mock.calls.filter(([k]) => k === "cherry");
  expect(snaps[29][2]).toBeLessThan(mix.snap / 4);
  expect(notes().every(n => n[3] < 4 && n[3] > 0.5)).toBe(true);
});

it("continues a string of clean first cuts across waves", () => {
  const { score, notes } = setup();
  for (let i = 1; i <= 3; i++) {
    score.hear([{ ...cut(i, i), id: i, depth: 1, parts: [0.24, 0.26] }], i);
  }
  expect(notes()[2][3]).toBeGreaterThan(notes()[1][3]);
  expect(notes()[1][3]).toBeGreaterThan(notes()[0][3]);
});

it("does not play an air miss when the cut follows the release", () => {
  const { score, out } = setup();
  const swipe = (stroke: number) => score.hear([
    { kind: "blade", time: stroke, at, speed: 18 },
    { kind: "stroke", phase: "end", at, time: stroke, stroke },
  ], stroke);
  swipe(1);
  score.hear([cut(1.04, 1)], 1.04);
  score.hear([], 1.1);
  expect(out.play.mock.calls.some(([kind]) => kind === "toss")).toBe(false);
  swipe(2);
  score.hear([], 2.1);
  expect(out.play.mock.calls.some(([kind]) => kind === "toss")).toBe(true);
});

it("announces a record once, and a returned heart separately", () => {
  const { score, notes } = setup();
  score.hear([start], 0);
  for (const value of [42, 45, 54]) {
    score.hear([{ kind: "score", score: value, gain: 3, word: null, at, why: "cut" }], 1);
  }
  expect(notes()).toHaveLength(pulse.record.length);
  score.hear([{ kind: "heart", left: 3, at }], 2);
  expect(notes()).toHaveLength(pulse.record.length + pulse.heart.length);
});

it("leaves the ending clear of late splashes until the next round", () => {
  const { score, out } = setup();
  const splash = { kind: "splash", at, strength: 0.9, liquid: "honey", time: 2 } as const;
  score.hear([start], 0);
  score.hear([{ ...start, phase: "over" }], 1);
  score.hear([splash], 2);
  expect(out.play.mock.calls.some(([kind]) => kind === "pour")).toBe(false);
  score.hear([start, splash], 3);
  expect(out.play.mock.calls.some(([kind]) => kind === "pour")).toBe(true);
});
