import { expect, it, vi } from "vitest";
import type { GameEvent } from "../game/contract";
import type { Output } from "./mix";
import { Score } from "./score";
import { mix, pulse } from "./tuning";

function setup(seed = 13) {
  const out = {
    play: vi.fn<Output["play"]>(), blade: vi.fn(), duck: vi.fn(), float: vi.fn(), quiet: vi.fn(), cancel: vi.fn(),
  };
  const score = new Score(out, seed);
  return { score, out, notes: () => out.play.mock.calls.filter(n => (n[0] === "note" || n[0] === "ring") && n[6] !== "reply") };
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

it("warns at the flare position when a burr wakes and withholds the reward on impact", () => {
  const { score, out, notes } = setup();
  score.hear([{ kind: "tossed", time: 0, id: 2, at, size: 1, hazard: true }], 0);
  expect(out.play).not.toHaveBeenCalled();
  score.hear([{ kind: "awake", id: 2, at: { x: 1, y: 0 } }], 0.6);
  expect(out.play.mock.calls[0].slice(0, 2)).toEqual(["warning", 0.6]);
  expect(out.play.mock.calls[0][4]).toBeGreaterThan(0);
  score.hear([{ ...cut(1, 1), hazard: true }, { kind: "ouch", at, left: 2 }], 1);
  expect(notes()).toHaveLength(0);
  expect(out.duck).toHaveBeenCalledWith(1, true);
});

it("crumbles a sleeping burr without a warning, splash, missed swipe or break in either chain", () => {
  const { score, out, notes } = setup();
  const clean = (time: number, stroke: number) => ({ ...cut(time, stroke), depth: 1, parts: [0.25, 0.25] as const });
  score.hear([clean(0, 1)], 0);
  score.hear([{ ...cut(0.1, 1), hazard: true }, { kind: "splash", time: 0.1, liquid: null, at, strength: 1 },
    cut(0.1, 1)], 0.1);
  score.hear([{ kind: "blade", time: 0.6, speed: 35, at }, { ...cut(0.6, 2), hazard: true },
    { kind: "stroke", time: 0.6, stroke: 2, phase: "end", at }], 0.6);
  score.hear([], 0.8);
  score.hear([clean(1.5, 3)], 1.5);
  expect(out.play.mock.calls.filter(n => n[0] === "crumble").map(n => n[1])).toEqual([0.1, 0.6]);
  expect(out.play.mock.calls.some(n => ["warning", "toss", "pour", "heart"].includes(n[0]))).toBe(false);
  expect(out.cancel).not.toHaveBeenCalledWith("run", expect.anything());
  expect(notes()).toHaveLength(3);
  expect(notes()[1][3]).toBeGreaterThan(notes()[0][3]);
  expect(notes()[2][3]).toBeGreaterThan(notes()[1][3]);
});

it("gives a step a small sign that always yields to the burr", () => {
  const { score, out } = setup();
  const step = { kind: "step", id: "line2", text: "2 in one stroke", at } as const;
  score.hear([step], 0);
  score.hear([step, { kind: "awake", id: 2, at }], 0.1);
  expect(out.cancel).toHaveBeenCalledWith("step", 0.1);
  score.hear([step], 0.2);
  score.hear([step], 0.5);
  score.hear([{ ...cut(0.6, 1), hazard: true }, { kind: "ouch", left: 2, at }, step], 0.6);
  expect(out.cancel).toHaveBeenCalledWith("step", 0.6);
  const signs = out.play.mock.calls.filter(([name]) => name === "step");
  expect(signs.map(n => n[1])).toEqual([0, 0.5]);
  expect(signs[0][6]).toBe("step");
  expect(signs[0][2]).toBeLessThan(mix.chime * 0.67);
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

it("gives a sealed graze a short dry edge, a smaller body and no liquid tail", () => {
  const { score, out } = setup();
  const nick = { x: 1, y: 0 };
  score.hear([{ ...cut(0, 1), spills: false, nick, parts: [0.025, 0.475] },
    { kind: "splash", at, strength: 1, time: 0, liquid: "cherry" }], 0);
  const dry = out.play.mock.calls;
  expect(dry.map(n => n[0])).toEqual(["plain", "dry", "note"]);
  expect(dry[0][4]).toBeGreaterThan(0);
  score.hear([cut(1, 2)], 1);
  expect(dry[1][2]).toBeLessThan(out.play.mock.calls[4][2] * 0.6);
  expect(dry[2][2]).toBeLessThan(out.play.mock.calls[5][2] * 0.6);
});

it("answers a clean first cut with a quiet octave, at most once per 180 ms", () => {
  const { score, out } = setup();
  const clean = { ...cut(0, 1), depth: 1, parts: [0.205, 0.295] as const };
  score.hear([clean], 0);
  const main = out.play.mock.calls.find(([kind]) => kind === "note")!;
  const replies = () => out.play.mock.calls.filter(call => call[6] === "reply");
  expect(replies()[0][1]).toBeCloseTo(main[1] + 0.052);
  expect(replies()[0][3]).toBeCloseTo(2 * main[3]);
  expect(replies()[0][2]).toBeLessThan(main[2]);
  score.hear([clean], 0.1);
  score.hear([{ ...clean, depth: 2 }], 0.28);
  score.hear([{ ...clean, parts: [0.2, 0.3] }], 0.4);
  expect(replies()).toHaveLength(1);
  score.hear([clean], 0.65);
  expect(replies()).toHaveLength(2);
});

it("marks a slow touch, but stays out of the way of an immediate cut", () => {
  const { score, out } = setup();
  const contact = { kind: "touch", id: 2, at, speed: 6, time: 0 } as const;
  score.hear([contact], 0);
  score.hear([{ ...contact, speed: 32 }], 0.3);
  score.hear([contact, cut(1, 2)], 1);
  expect(out.play.mock.calls.filter(([name]) => name === "contact")).toHaveLength(1);
});

it("fits the five notes into 160 ms, cancels the meter and leaves the tears on contact", () => {
  const { score, out, notes } = setup();
  const frames = [0, 1, 1, 2, 3];
  for (let f = 0; f <= 3; f++) {
    const time = f / 60;
    const batch: GameEvent[] = frames.filter(n => n === f).map(() => ({
      ...cut(time, 1), depth: 1, parts: [0.24, 0.26],
    }));
    if (f === 0 || f === 2) batch.push({ kind: "charge", level: 0.82 });
    score.hear(batch, time);
  }
  const hits = out.play.mock.calls.filter(([name]) => name === "cherry");
  expect(hits.map(n => n[1])).toEqual(frames.map(f => f / 60));
  const line = notes().filter(n => n[6] === "run");
  expect(line).toHaveLength(5);
  expect(line[4][2]).toBeGreaterThan(line[0][2] * 0.8);
  for (const [i, note] of line.entries()) {
    expect(note[1]).toBeCloseTo(i * 0.038, 6);
    if (i) expect(note[3]).toBeGreaterThan(line[i - 1][3]);
  }
  const meter = notes().filter(n => n[6] === "meter");
  expect(meter[0][1]).toBeGreaterThan(1 / 60);
  expect(out.cancel).toHaveBeenCalledWith("meter", 1 / 60);
  expect(out.cancel).toHaveBeenCalledWith("reply", 1 / 60);
});

it("gives the burr the first 80 ms even if the other piece was cut first", () => {
  const { score, out, notes } = setup();
  const splash = { kind: "splash", at, time: 1, strength: 1, liquid: "cherry" } as const;
  score.hear([cut(1, 1), splash, { ...cut(1, 1), hazard: true }, { kind: "ouch", left: 1, at }], 1);
  score.hear([cut(1.07, 1), splash], 1.07);
  expect(notes()).toHaveLength(0);
  expect(out.play.mock.calls.filter(n => n[0] === "cherry").every(n => n[2] <= mix.snap * 0.1)).toBe(true);
  expect(out.play.mock.calls.filter(n => n[0] === "warning")[0][1]).toBe(1);
  expect(out.play.mock.calls.some(n => n[0] === "pour")).toBe(false);
  score.hear([cut(1.09, 2), splash], 1.09);
  expect(notes()).toHaveLength(1);
  expect(out.play.mock.calls.some(n => n[0] === "pour")).toBe(true);
});

it("places three short descending notes against the drop and cancels them on an early exit", () => {
  const { score, out, notes } = setup();
  score.hear([{ kind: "rush", phase: "start", seconds: 7.6, cuts: 0 }], 0);
  score.hear([{ kind: "rush", phase: "ending", seconds: 1.7, cuts: 0 }], 6.3);
  const count = notes();
  expect(count).toHaveLength(3);
  for (const [i, note] of count.entries()) {
    expect(note[0]).toBe("note");
    expect(note[6]).toBe("count");
    expect(8 - note[1]).toBeCloseTo((3 - i) * 0.24);
    if (i) expect(note[3]).toBeLessThan(count[i - 1][3]);
  }
  score.hear([{ kind: "ouch", at, left: 1 }, { kind: "rush", phase: "end", seconds: 0, cuts: 0 }], 7.4);
  expect(out.cancel).toHaveBeenCalledWith("count", 7.4);
  expect(out.play.mock.calls.find(n => n[0] === "fall")![1]).toBe(7.4);
});

it("holds the picture and the last spatial heart for 700 ms before either ending", () => {
  for (const kind of ["ouch", "miss"] as const) {
    const { score, out, notes } = setup();
    score.hear([start], 0);
    score.hear([{ kind, left: 0, at }, { ...start, phase: "over", score: kind === "ouch" ? 40 : 50 }], 2);
    const losses = out.play.mock.calls.filter(n => n[0] === "heart");
    expect(losses).toHaveLength(1);
    expect(losses[0][1]).toBe(2);
    expect(losses[0][3]).toBe(kind === "ouch" ? 0.84 : 1);
    expect(losses[0][4]).toBeLessThan(0);
    expect(notes()[0][1]).toBe(2.7);
  }
});

it("rests after the last body and after a drop, even if the finale arrives late", () => {
  const { score, out } = setup();
  const toss = (id: number) => ({ kind: "tossed", id, time: 0, at, hazard: false, size: 1 } as const);
  const gone = (id: number) => ({ kind: "lost", id, time: 0, wasCut: true, hazard: false } as const);
  score.hear([start, toss(1), toss(2)], 0);
  score.hear([gone(1)], 0.2);
  expect(out.cancel).not.toHaveBeenCalledWith("music", 0.2);
  score.hear([gone(2), { kind: "miss", left: 2, at }], 0.4);
  expect(out.cancel).toHaveBeenCalledWith("music", 0.4);
  out.play.mockClear();
  for (let i = 25; i < 105; i++) score.hear([], i / 60);
  expect(out.play).not.toHaveBeenCalled();
  score.hear([toss(3), { kind: "rush", phase: "start", seconds: 6.6, cuts: 0 }], 2);
  score.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 0 }], 8.6);
  score.hear([toss(4)], 9);
  out.play.mockClear();
  score.hear([{ kind: "gush", liquid: "cherry", at, time: 9, strength: 1 }], 9.01);
  for (let i = 541; i < 650; i++) score.hear([], i / 60);
  expect(out.play).not.toHaveBeenCalled();
  score.hear([toss(5)], 11);
  for (let i = 661; i < 730; i++) score.hear([], i / 60);
  expect(out.play.mock.calls.some(n => n[0] === "kick")).toBe(true);
});

it("lets the star count up to five, silently losing a ray if a target leaves", () => {
  const { score, out } = setup();
  const counts = [1, 2, 3, 4, 5, 5, 6, 3, 4, 0, 1];
  for (const [i, count] of counts.entries()) score.hear([{ kind: "hold", count, at }], i / 4);
  const ticks = out.play.mock.calls.filter(n => n[0] === "tick");
  expect(ticks.map(n => n[1])).toEqual([0, 0.25, 0.5, 0.75, 1, 2, 2.5]);
  expect(ticks[0][4]).toBeLessThan(0);
  for (let i = 1; i < 5; i++) expect(ticks[i][3]).toBeGreaterThan(ticks[i - 1][3]);
  expect(ticks[5][3]).toBe(ticks[3][3]);
  expect(ticks[6][3]).toBe(ticks[0][3]);
});

it("keeps the last heart under the band, recedes and skips rests, weightless and recovery", () => {
  const { score, out } = setup();
  score.hear([start, { kind: "ouch", left: 1, at }], 1);
  const beats = () => out.play.mock.calls.filter(n => n[0] === "heartbeat");
  for (let i = 61; i <= 180; i++) score.hear([], i / 60, i / 60 + 3);
  expect(beats()).toHaveLength(2);
  for (const [i, beat] of beats().entries()) {
    expect(Math.abs(beat[1] + 3 - (5 + i) / 1.05)).toBeLessThan(1 / 60);
  }
  expect(beats()[1][2]).toBeLessThan(beats()[0][2]);
  score.hear([{ kind: "rush", phase: "start", seconds: 6.6, cuts: 0 }], 3);
  score.hear([], 4);
  score.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 0 }], 5);
  score.hear([], 6);
  score.hear([{ kind: "tossed", at, time: 7, id: 1, size: 1, hazard: false }, { kind: "heart", left: 2, at }], 7);
  score.hear([], 8);
  expect(beats()).toHaveLength(2);
});

it("gives busier skies more weight and resolves even with no pieces left to land", () => {
  const strikes = [0, 3, 18, 64].map(cuts => {
    const { score, out } = setup();
    score.hear([{ kind: "rush", phase: "end", seconds: 0, cuts }], 2);
    const played = out.play.mock.calls;
    expect(played[0].slice(0, 3)).toEqual(["fall", 2, mix.fall]);
    if (cuts) {
      expect(played.at(-1)![0]).toBe("settle");
      expect(played[1][1]).toBeGreaterThan(2.08);
      expect(played.at(-1)![1]).toBeCloseTo(2.74);
    } else expect(played).toHaveLength(1);
    return played.filter(n => n[0] === "rim");
  });
  for (const [i, hits] of strikes.entries()) {
    if (i) expect(hits.length).toBeGreaterThan(strikes[i - 1].length);
    if (i > 1) {
      expect(hits[0][2]).toBeGreaterThan(strikes[i - 1][0][2]);
      expect(hits[0][3]).toBeLessThan(strikes[i - 1][0][3]);
    }
  }
});

it("gives the waiting star space but restarts the band if the star is missed", () => {
  const { score, out } = setup();
  score.hear([start], 0);
  out.play.mockClear();
  score.hear([{ kind: "hold", count: 1, at }], 0.1);
  for (let i = 7; i < 40; i++) score.hear([], i / 60);
  expect(out.play.mock.calls.map(n => n[0])).toEqual(["tick"]);
  for (let i = 40; i < 82; i++) score.hear([], i / 60);
  expect(out.play.mock.calls.some(n => n[0] === "kick")).toBe(true);
});

it("answers a cluster of tiny fragments once without a note, touch or near miss", () => {
  const { score, out } = setup();
  const burst = { kind: "burst", id: 2, at, time: 1, liquid: "cherry", flavour: "lime" } as const;
  score.hear([{ kind: "blade", speed: 23, at, time: 1 },
    { kind: "touch", time: 1, at, speed: 7, id: 2 }, burst, burst], 1);
  score.hear([{ kind: "stroke", phase: "end", at, time: 1.03, stroke: 1 }], 1.03);
  score.hear([], 1.2);
  expect(out.play.mock.calls.map(n => n[0])).toEqual(["plain"]);
  expect(out.play.mock.calls[0][2]).toBeLessThan(mix.snap / 4);
});

it("follows quick and slow falls at the same cut count and caps a missing last exit", () => {
  // The two final drops from the review, as frames after the gravity event.
  for (const [exits, target] of [
    [[29, 30, 36, 39, 41, 44, 45, 46], 0.75],
    [[21, 36, 46, 48, 60], 0.9],
    [[Infinity], 0.9],
  ] as const) {
    const { score, out } = setup();
    score.hear(exits.map((_, id) => ({ kind: "tossed", id, time: 0, at, size: 1, hazard: false })), 0);
    score.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 30 }], 1);
    for (let frame = 1; frame <= 80; frame++) {
      const time = 1 + frame / 60;
      const id = exits.findIndex(n => n === frame);
      score.hear(id < 0 ? [] : [{ kind: "lost", id, time, hazard: false, wasCut: true }], time);
    }
    const played = out.play.mock.calls;
    expect(played.find(n => n[0] === "fall")![1]).toBe(1);
    const last = played.filter(n => n[0] === "rim");
    expect(last).toHaveLength(7);
    const note = played.filter(n => n[0] === "settle");
    expect(note).toHaveLength(1);
    expect(note[0][1]).toBeCloseTo(1 + target, 5);
    expect(note[0][1] - last.at(-1)![1]).toBeGreaterThanOrEqual(0.079);
  }
});

it("drops a pending landing when the round ends or restarts", () => {
  for (const phase of ["over", "start"] as const) {
    const { score, out } = setup();
    score.hear([start, { kind: "tossed", id: 1, time: 0, at, hazard: false, size: 1 }], 0);
    score.hear([{ kind: "rush", phase: "end", seconds: 0, cuts: 26 }], 1);
    score.hear([{ ...start, phase }], 1.4);
    score.hear([], 1.88);
    expect(out.play.mock.calls.some(n => n[0] === "settle")).toBe(false);
  }
});
