import { expect, test } from "vitest";
import { STEPS } from "../src/game/steps.ts";
import { createRecords } from "../src/game/records.ts";
import { highlight, verdict, wordsOf } from "../src/ui/card.ts";
import { sizesOf, weekOf } from "../src/ui/days.ts";
import { lengthOf, standOf } from "../src/ui/digits.ts";
import { doneName, hardestOf } from "../src/ui/feats.ts";
import { Flow, TIMES, type Hooks } from "../src/ui/flow.ts";
import { setLine } from "../src/ui/letters.ts";
import { buzzFor } from "../src/ui/phone.ts";
import { frameOf } from "../src/ui/photo.ts";
import { fountainOf, placesOf, shapeOf } from "../src/ui/places.ts";
import { beside } from "../src/ui/pops.ts";
import { readSettings, safely, writeSettings } from "../src/ui/settings.ts";
import { WORDS } from "../src/game/tuning.ts";

const FRAME = 1 / 60;
/** Seconds that the number takes in these tests. */
const COUNTS = 0.6;
const NEXT = TIMES.hold + COUNTS + TIMES.read;

function play() {
  const said: string[] = [];
  const say = (name: string) => (what?: unknown) => void said.push(what === undefined ? name : `${name} ${what}`);
  const show = () => (said.push("show"), COUNTS);
  const hooks: Hooks = { show, open: say("open"), begin: say("begin"), hold: say("hold"), gather: say("gather"), arm: say("arm"), halt: say("halt"), count: say("count") };
  const flow = new Flow(hooks);
  const run = (seconds: number, isDown = false) => {
    let world = 0;
    for (let t = 0; t < seconds; t += FRAME) world += flow.step(FRAME, isDown);
    return world;
  };
  return { flow, said, run };
}

test("a round ends with a look at what cost it, then with its number, and then the next one can be cut", () => {
  const { flow, said, run } = play();
  run(3);
  expect(said).toEqual([]);
  flow.cut("daily");
  flow.cut("main");
  run(TIMES.opening + 0.05);
  expect(said).toEqual(["open", "begin daily"]);
  said.length = 0;
  flow.over();
  run(TIMES.hold - 0.05);
  expect(said).toEqual(["hold"]);
  run(0.1);
  expect(said).toEqual(["hold", "show"]);
  flow.cut("main");
  run(NEXT - TIMES.hold - 0.15);
  expect(said).toEqual(["hold", "show", "gather"]);
  run(0.2);
  expect(said).toEqual(["hold", "show", "gather", "arm"]);
  expect(NEXT).toBeLessThan(1.9);
  flow.cut("main");
  run(1);
  expect(said.at(-1)).toBe("begin main");
});

test("a hand that swings on has to rest before it can cut the next jelly, but cannot stop the game", () => {
  for (const swings of [true, false]) {
    const { flow, said, run } = play();
    flow.cut("main");
    run(1);
    flow.over();
    // Strokes of 0.2 seconds with 0.1 between them.
    for (let t = 0; t < NEXT + 0.6; t += 0.3) run(0.2, true), run(0.1);
    expect(said).not.toContain("arm");
    if (swings) for (let t = 0; t < TIMES.latest; t += 0.3) run(0.2, true), run(0.1);
    else run(TIMES.rest);
    expect(said).toContain("arm");
  }
});

test("a pause stops the world, counts down, and can be paused again", () => {
  const { flow, said, run } = play();
  flow.cut("main");
  run(1);
  said.length = 0;
  flow.pause();
  flow.pause();
  expect(run(5)).toBe(0);
  flow.resume();
  expect(run(TIMES.beat * 1.5)).toBe(0);
  flow.pause();
  expect(run(2)).toBe(0);
  flow.resume();
  run(TIMES.beat * 3 + 0.05);
  expect(said).toEqual(["halt true", "count 3", "count 2", "count null", "halt true", "count 3", "count 2", "count 1", "count null", "halt false"]);
  expect(run(1)).toBeCloseTo(1, 1);
});

test("a round that nobody plays pauses by itself, and one that somebody plays does not", () => {
  const { flow, said, run } = play();
  run(2 * TIMES.away);
  flow.cut("main");
  run(1);
  said.length = 0;
  run(TIMES.away - 2);
  run(0.2, true);
  run(TIMES.away - 1);
  expect(said).toEqual([]);
  run(2);
  expect(said).toEqual(["halt true"]);
  expect(run(60)).toBe(0);
  flow.resume();
  run(TIMES.beat * 3 + 0.05);
  expect(flow.halted).toBe("no");
  run(TIMES.away - 1);
  expect(flow.halted).toBe("no");
});

test("nobody has to wait for a count where nothing can be lost", () => {
  const { flow, said } = play();
  flow.pause();
  flow.resume();
  expect(said).toEqual(["halt true", "halt false"]);
});

test("settings survive whatever is in the storage", () => {
  const keepOf = (text: string | null) => ({ read: () => text, write: () => {} });
  const usual = readSettings(keepOf(null), false);
  for (const text of ["", "null", "7", "[]", "{", '"x"', '{"music":"loud","effects":-1,"muted":1,"calm":null}', '{"music":1e999}']) expect(readSettings(keepOf(text), false)).toEqual(usual);
  expect(readSettings(keepOf(null), true).calm).toBe(true);
  const forbidden = safely(() => {
    throw new Error("no storage");
  });
  expect(readSettings(forbidden, false)).toEqual(usual);
  writeSettings(forbidden, usual);
  const map = new Map<string, string>(), keep = safely(() => ({ getItem: (key) => map.get(key) ?? null, setItem: (key, text) => void map.set(key, text) }));
  writeSettings(keep, { ...usual, music: 0.25, buzz: false });
  expect(readSettings(keep, false)).toEqual({ ...usual, music: 0.25, buzz: false });
});

test("digits roll over like those of a counter", () => {
  expect([0, 1, 2].map((place) => standOf(129, place))).toEqual([9, 2, 1]);
  expect(standOf(129.5, 1)).toBeCloseTo(2.5);
  expect(standOf(129.5, 2)).toBe(1);
  expect(standOf(199.25, 2)).toBeCloseTo(1.25);
  expect(standOf(9.75, 0)).toBeCloseTo(9.75);
  expect([0, 9, 10, 4564, 99999999].map(lengthOf)).toEqual([1, 1, 2, 4, 7]);
});

test("what pops up stays in the picture, beside the jelly and off the liquid that falls out of it", () => {
  const size = { width: 110, height: 44 }, room = { width: 390, height: 844 }, clear = 50;
  const gap = (at: { x: number; y: number }, x: number, y: number) => Math.hypot(Math.max(0, Math.abs(at.x - x) - 55), Math.max(0, Math.abs(at.y - y) - 22));
  for (const x of [30, 195, 360]) for (const y of [150, 400, 760]) for (const turn of [0, 0.5, 1.3, 2, 3.1, 4.5]) for (const flow of [{ x: 0, y: 0 }, { x: 30 * Math.cos(turn), y: 30 * Math.sin(turn) + 25 }]) {
    const at = beside({ at: { x, y }, clear, way: { x: Math.cos(turn), y: Math.sin(turn) }, flow, top: 80 }, size, room)!;
    expect(at.x).toBeGreaterThanOrEqual(55);
    expect(at.x).toBeLessThanOrEqual(335);
    expect(at.y).toBeGreaterThanOrEqual(102);
    expect(at.y).toBeLessThanOrEqual(822);
    expect(gap(at, x, y)).toBeGreaterThan(clear - 2);
    expect(gap(at, x + flow.x, y + flow.y)).toBeGreaterThan(0.6 * clear - 2);
  }
});

test("two things that pop up at the same place both can be read", () => {
  const size = { width: 110, height: 44 }, room = { width: 390, height: 844 }, site = { at: { x: 195, y: 400 }, clear: 50, way: { x: 1, y: 0 }, flow: { x: 10, y: 25 }, top: 80 };
  const first = beside(site, size, room)!, second = beside(site, size, room, [{ ...first, ...size }])!;
  expect(Math.abs(first.x - second.x) >= 109 || Math.abs(first.y - second.y) >= 43).toBe(true);
});

test("nothing pops up on a hazard or near one, and rather not at all", () => {
  const size = { width: 110, height: 44 }, room = { width: 390, height: 844 }, site = { at: { x: 195, y: 400 }, clear: 50, way: { x: 1, y: 0 }, flow: { x: 0, y: 25 }, top: 80 };
  const usual = beside(site, size, room)!, danger = { ...usual, reach: 40 }, at = beside(site, size, room, [], [danger])!;
  expect(Math.hypot(Math.max(0, Math.abs(at.x - danger.x) - 55), Math.max(0, Math.abs(at.y - danger.y) - 22))).toBeGreaterThanOrEqual(60);
  expect(beside(site, size, room, [], [{ ...site.at, reach: 400 }])).toBeNull();
});

test("the end tells what was best, and how close it was", () => {
  const tally = { score: 900, seconds: 60, line: 4, sky: 20, rushes: 2, clean: 5, cut: 30, waves: 20 };
  expect(highlight({ tally, broken: ["clean"], best: { score: 1000, line: 4, sky: 30, clean: 5 } })).toEqual({ text: "5 clean cuts in a row, a new best", isBest: true });
  expect(highlight({ tally, broken: [], best: { score: 1000, line: 5, sky: 21, clean: 9 } }).text).toBe("20 cuts weightless, best 21");
  expect(highlight({ tally, broken: [], best: { score: 1000, line: 4, sky: 21, clean: 9 } }).text).toBe("20 cuts weightless, best 21");
  expect(highlight({ tally, broken: [], best: { score: 1000, line: 9, sky: 60, clean: 9 } }).text).toBe("5 clean cuts in a row");
  // The picture says already how many there were in one stroke.
  const records = { tally: { ...tally, line: 3, sky: 27, clean: 3 }, broken: ["line", "sky"], best: { score: 1000, line: 3, sky: 27, clean: 5 } };
  expect(highlight(records).text).toBe("3 in one stroke, a new best");
  expect(highlight(records, 3).text).toBe("27 cuts weightless, a new best");
  expect(highlight({ ...records, broken: ["line"], best: { ...records.best, sky: 90 } }, 3).text).toBe("3 in one stroke, a new best");
  expect(highlight({ ...records, broken: [], best: { score: 1000, line: 9, sky: 90, clean: 9 } }, 3).text).toBe("27 cuts weightless");
  expect(highlight({ ...records, broken: [], best: { score: 1000, line: 4, sky: 90, clean: 9 } }, 3).text).toBe("3 in one stroke, best 4");
  expect(highlight({ tally: { ...tally, line: 0, sky: 0, clean: 1, cut: 1 }, broken: [], best: { score: 1, line: 0, sky: 0, clean: 1 } }).text).toBe("1 jelly cut");
  expect(verdict(900, 0)).toBe("");
  expect(verdict(900, 1000)).toBe("100 short of your best");
  expect(verdict(100, 1000)).toBe("Best 1\u2009000");
  expect(verdict(1000, 1000)).toBe("Exactly your best");
});

test("a card says one great thing and one next thing, and never the same twice", () => {
  const tally = { score: 1900, seconds: 60, line: 3, sky: 19, rushes: 1, clean: 2, cut: 30, waves: 20 }, best = { score: 2625, line: 4, sky: 28, clean: 4 };
  const plain = { tally, broken: [], before: 2625, best, done: null, next: "5 in one stroke", day: null };
  expect(wordsOf(plain)).toEqual({ note: "725 short of your best", gold: "", told: "Next: 5 in one stroke" });
  expect(wordsOf({ ...plain, done: "4 in one stroke", before: 900 })).toEqual({ note: "", gold: "4 in one stroke", told: "Next: 5 in one stroke" });
  expect(wordsOf({ ...plain, broken: ["sky"] }).gold).toBe("19 cuts weightless, a new best");
  // Nothing is left to do, so what was best is worth telling again.
  expect(wordsOf({ ...plain, next: null })).toEqual({ note: "725 short of your best", gold: "", told: "3 in one stroke, best 4" });
});

test("a feat that is done does not sound like one that is still to do", () => {
  for (const { id } of STEPS) expect(doneName(id), id).toMatch(/^([0-9]|You |The |A |Nothing |Two |Just |Today|Weightless )/);
  expect(hardestOf(["line2", "gold", "line3"])).toBe("You caught the golden duck");
  expect(hardestOf(["day"])).toBeNull();
});

test("the first go of a day counts, and its card says so", () => {
  let kept = "";
  const records = createRecords({ read: () => kept, write: (text) => void (kept = text) }), now = new Date(2026, 11, 23, 23, 30);
  const tally = { score: 2410, seconds: 60, line: 3, sky: 9, rushes: 1, clean: 2, cut: 30, waves: 20 };
  expect(weekOf(now, records.dayOf)).toEqual([{ seed: 20261223, colour: "kiwi", score: null }]);
  records.add("daily", 20261220, { ...tally, score: 600 });
  records.add("daily", 20261222, tally);
  records.add("daily", 20261223, { ...tally, score: 3188 });
  records.add("daily", 20261223, { ...tally, score: 9000 });
  const week = weekOf(now, createRecords({ read: () => kept, write: () => {} }).dayOf);
  expect(week.map(({ score }) => score)).toEqual([600, null, 2410, 3188]);
  const sizes = sizesOf(week);
  expect([sizes[1], sizes[3]]).toEqual([0, 1]);
  expect(sizes[2]).toBeGreaterThan(sizes[0]!);
  const result = { tally: { ...tally, score: 3188 }, broken: [], before: 0, best: { score: 9000, line: 5, sky: 30, clean: 9 }, done: null, next: "clear the sky" };
  expect(wordsOf({ ...result, day: { week, counts: true } })).toEqual({ note: "Yesterday 2\u2009410", gold: "", told: "Next: clear the sky" });
  expect(wordsOf({ ...result, tally: { ...tally, score: 9000 }, day: { week, counts: false } }).note).toBe("Today stays 3\u2009188");
  // A round of nothing was played as well.
  records.add("daily", 20261224, { ...tally, score: 0 });
  expect(records.dayOf(20261224)).toBe(0);
});

test("a week goes back over the end of a month and of summer time", () => {
  expect(weekOf(new Date(2027, 2, 3), () => 1).map(({ seed }) => seed)).toEqual([20270225, 20270226, 20270227, 20270228, 20270301, 20270302, 20270303]);
  expect(weekOf(new Date(2026, 10, 2, 0, 5), () => 1).map(({ seed }) => seed).slice(3)).toEqual([20261030, 20261031, 20261101, 20261102]);
});

test("the jellies of a new best fly beside the words", () => {
  for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1280, 800], [2200, 1000]] as const) {
    const y = 18 * Math.max(Math.tan((14 * Math.PI) / 180), (0.225 * height) / width), half = { x: (y * width) / height, y }, shape = shapeOf(width, height);
    for (const top of fountainOf(shape, half)) {
      const [px, py] = [(width * (1 + top.x / half.x)) / 2, (height * (1 - top.y / half.y)) / 2], reach = (0.65 * height) / (2 * half.y);
      // Where the words of the card are, see ui.css.
      const [left, right, foot] = shape === "low" ? [0, 0.58, 1] : shape === "tall" ? [0, 1, 0.42] : [0.28, 0.72, 0.52];
      expect(px + reach < left * width || px - reach > right * width || py - reach > foot * height, `${width} ${px}`).toBe(true);
    }
  }
});

test("the picture of a line holds all of it and never leaves the game", () => {
  for (const [width, height] of [[780, 1688], [1688, 780], [2560, 1600]] as const) {
    const y = 18 * Math.max(Math.tan((14 * Math.PI) / 180), (0.225 * height) / width), half = { x: (y * width) / height, y };
    for (const spots of [[{ x: 0, y: 0 }], [{ x: -half.x, y: -half.y }, { x: -half.x + 1, y: -half.y }], [{ x: -2, y: 1 }, { x: 0, y: 1.5 }, { x: 2.2, y: 1 }]]) {
      const [left, top, wide, high] = frameOf(spots, half, width, height);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + wide).toBeLessThanOrEqual(width + 1e-6);
      expect(top + high).toBeLessThanOrEqual(height + 1e-6);
      expect(wide / high).toBeCloseTo(1.5);
      for (const { x, y: at } of spots) {
        expect((width * (1 + x / half.x)) / 2).toBeGreaterThanOrEqual(left - 1e-6);
        expect((height * (1 - at / half.y)) / 2).toBeLessThanOrEqual(top + high + 1e-6);
      }
    }
  }
});

test("every word of the rules can be written with our letters", () => {
  for (const word of Object.values(WORDS).flat()) expect(setLine(word).letters.length, word).toBe(word.replaceAll(" ", "").length);
});

test("the jelly that waits is inside every picture", () => {
  for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1280, 800], [2200, 1000], [320, 568], [568, 320]] as const) {
    const y = 18 * Math.max(Math.tan((14 * Math.PI) / 180), (0.225 * height) / width), half = { x: (y * width) / height, y };
    for (const { at, size } of Object.values(placesOf(shapeOf(width, height), half))) {
      expect(Math.abs(at.x) + 1.1 * size).toBeLessThan(half.x);
      expect(Math.abs(at.y) + 0.9 * size).toBeLessThan(half.y);
    }
  }
});

test("a phone shakes most for what must not be cut", () => {
  const at = { x: 0, y: 0 };
  expect(buzzFor([{ kind: "score", score: 1, gain: 1, at, word: null, why: "cut" }])).toBeNull();
  expect(buzzFor([{ kind: "score", score: 1, gain: 1, at, word: "Phew", why: "cut" }])).toBe(16);
  expect(buzzFor([{ kind: "score", score: 1, gain: 1, at, word: "Phew", why: "cut" }, { kind: "ouch", left: 1, at }])).toBeInstanceOf(Array);
});
