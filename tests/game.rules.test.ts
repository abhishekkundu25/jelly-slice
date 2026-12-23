import { describe, expect, it } from "vitest";
import { CAST, type Kind } from "../src/game/cast.ts";
import type { Command, GameEvent, Spot, Toss } from "../src/game/contract.ts";
import { createRecords, seedOfDay } from "../src/game/records.ts";
import { seasoned, used } from "../src/game/round.ts";
import { createRules, type Game } from "../src/game/rules.ts";
import { BURRS, COMBO, HEARTS, HEAT, LATE, METER, NEW, POINTS, RUSH, WARM } from "../src/game/tuning.ts";

const HALF: Spot = { x: 8, y: 5 }, FRAME = 1 / 60;
type Of<K extends GameEvent["kind"]> = Extract<GameEvent, { kind: K }>;

const kindOf = (toss: Toss): Kind =>
  toss.hazard ? "burr" : (Object.keys(CAST) as Kind[]).find((kind) => kind !== "burr" && CAST[kind].moulds.includes(toss.mould) && CAST[kind].flavours.includes(toss.flavour)) ?? "plain";

/** A round in which the test decides what happens to every jelly. */
function table(mode = "main", seed = 5, game: Game = createRules(seasoned)) {
  let time = 0, queue: { toss: Toss; at: number }[] = [], heard: GameEvent[] = [], stroke = 0;
  const air: Toss[] = [], events: GameEvent[] = [], commands: Command[] = [];
  game.start(mode, seed, HALF);
  const step = () => {
    const out = game.step(FRAME, heard);
    heard = [];
    events.push(...out.events);
    commands.push(...out.commands);
    for (const command of out.commands) if (command.kind === "toss") queue.push({ toss: command.toss, at: time + command.toss.delay });
    time += FRAME;
    for (const { toss } of queue.filter(({ at }) => at <= time)) {
      air.push(toss);
      heard.push({ kind: "tossed", time, id: toss.id, at: toss.from, size: toss.size, hazard: toss.hazard });
    }
    queue = queue.filter(({ at }) => at > time);
  };
  const self = {
    game, air, events, commands,
    all: <K extends GameEvent["kind"]>(kind: K) => events.filter((event): event is Of<K> => event.kind === kind),
    wait(seconds: number) {
      for (let i = 0; i < seconds * 60; i++) step();
    },
    /** Waits until such a jelly has been tossed, and lets all others be cut on the way. */
    until(test: (toss: Toss) => boolean, seconds = 200): Toss {
      for (let i = 0; i < seconds * 60; i++) {
        const found = air.find(test);
        if (found) return found;
        for (const toss of [...air]) toss.hazard ? self.lose(toss) : self.cut([toss], 0.3);
        step();
      }
      throw new Error("It never came");
    },
    cut(tosses: readonly Toss[], share = 0.5, y = 0, spills = true) {
      stroke++;
      heard.push({ kind: "stroke", time, stroke, phase: "start", at: { x: 0, y } });
      for (const toss of tosses) {
        if (air.includes(toss)) air.splice(air.indexOf(toss), 1);
        heard.push({ kind: "cut", time, id: toss.id, stroke, at: { x: 0, y }, speed: 20, whole: 1, parts: [share, 1 - share], depth: 1, liquid: toss.liquid, flavour: toss.flavour, hazard: toss.hazard, spills: spills && toss.liquid !== null, nick: { x: 0, y } });
      }
      heard.push({ kind: "stroke", time, stroke, phase: "end", at: { x: 0, y } });
    },
    lose(toss: Toss) {
      air.splice(air.indexOf(toss), 1);
      heard.push({ kind: "lost", time, id: toss.id, wasCut: false, hazard: toss.hazard });
    },
  };
  return self;
}

const ordinary = (toss: Toss) => ["plain", "small"].includes(kindOf(toss));
const isStar = (toss: Toss) => toss.mould === "star";

describe("a round", () => {
  it("starts at once, with a first jelly within half a second", () => {
    const { events, commands, wait } = table();
    wait(0.1);
    expect(events.filter(({ kind }) => kind === "round")).toMatchObject([{ phase: "ready" }, { phase: "start" }]);
    expect(commands[0]).toEqual({ kind: "clear" });
    expect(commands.find((command) => command.kind === "toss")!.toss.delay).toBeLessThan(0.5);
  });

  it("stands still while no time goes by, and goes on after that", () => {
    const [plain, paused] = [0, 5].map((pauses) => {
      const game = createRules(), commands: Command[] = [];
      game.start("main", 1, HALF);
      for (let i = 0; i < 1200; i++) {
        commands.push(...game.step(FRAME, []).commands);
        for (let k = 0; k < pauses; k++) commands.push(...game.step(0, []).commands);
      }
      return commands;
    });
    expect(plain!.filter(({ kind }) => kind === "toss").length).toBeGreaterThan(1);
    expect(paused).toEqual(plain);
  });

  it("is the same for the same seed and the same hand", () => {
    const [one, two] = [table("main", 8), table("main", 8)].map((round) => {
      round.until(isStar);
      return round.commands;
    });
    expect(one).toEqual(two);
  });

  it("ends with the last heart, slows down and says so once", () => {
    const round = table();
    for (let i = 0; i < HEARTS; i++) {
      round.lose(round.until(ordinary));
      round.wait(2);
    }
    round.wait(5);
    expect(round.all("miss").map(({ left }) => left)).toEqual([2, 1, 0]);
    expect(round.all("round").filter(({ phase }) => phase === "over")).toHaveLength(1);
    expect(round.commands.at(-1)).toMatchObject({ kind: "time" });
    const { score } = round.game.tally;
    round.cut([round.air[0] ?? round.commands.flatMap((command) => (command.kind === "toss" ? command.toss : []))[0]!]);
    round.wait(0.1);
    expect(round.game.tally.score).toBe(score);
  });

  it("takes one heart for one mistake, however much falls", () => {
    const round = table();
    round.until(ordinary);
    const first = round.air.find(ordinary)!;
    round.lose(first);
    round.wait(0.1);
    const next = round.until((toss) => ordinary(toss) && toss !== first, 1);
    round.lose(next);
    round.wait(0.1);
    expect(round.all("miss")).toHaveLength(1);
  });

  it("takes a heart for a burr, but not for one that nobody can have seen yet", () => {
    const early = table();
    early.cut([early.until(({ hazard }) => hazard)]);
    early.wait(0.1);
    expect(early.all("ouch")).toHaveLength(0);
    const late = table(), burr = late.until(({ hazard }) => hazard);
    late.wait(BURRS.asleep - 0.1);
    expect(late.all("awake")).toHaveLength(0);
    // The first waves run slower than real time.
    late.wait(0.3);
    expect(late.all("awake")).toMatchObject([{ id: burr.id }]);
    late.cut([burr]);
    late.wait(0.1);
    expect(late.all("ouch")).toMatchObject([{ left: HEARTS - 1 }]);
  });
});

describe("points", () => {
  it("are more for a line than for its parts", () => {
    const pays = (together: boolean) => {
      const round = table("main", 3);
      round.until((toss) => ordinary(toss) && round.air.filter(ordinary).length > 1);
      const two = round.air.filter(ordinary).slice(0, 2), before = round.game.tally.score;
      if (together) round.cut(two, 0.3);
      else {
        round.cut([two[0]!], 0.3);
        round.wait(0.1);
        round.cut([two[1]!], 0.3);
      }
      round.wait(0.4);
      return round.game.tally.score - before;
    };
    expect(pays(true) - pays(false)).toBe(COMBO.pays[0]);
  });

  it("are more for each clean cut in a row, and start again after one that is not", () => {
    const round = table(), gain = (share: number) => {
      const jelly = round.air.find(ordinary) ?? round.until(ordinary);
      const from = round.events.length;
      round.cut([jelly], share);
      round.wait(0.05);
      return round.events.slice(from).find((event): event is Of<"score"> => event.kind === "score")!.gain % 5;
    };
    round.wait(0.5);
    // Every point beyond a multiple of five is for being clean.
    expect(gain(0.3)).toBe(0);
    expect(gain(0.5)).toBe(3);
  });

  it("reward waiting until the last moment", () => {
    const gain = (seconds: number, y: number) => {
      const round = table(), jelly = round.until(ordinary);
      round.wait(seconds);
      const before = round.game.tally.score;
      round.cut([jelly], 0.3, y);
      round.wait(0.05);
      return round.game.tally.score - before;
    };
    expect(gain(1.9, -0.8 * HALF.y) - gain(0.4, -0.8 * HALF.y)).toBe(LATE.bonus);
  });

  it("run out for one jelly, so that nobody minces it", () => {
    const round = table(), jelly = round.until(ordinary);
    for (let i = 0; i < 20; i++) round.cut([jelly]);
    round.wait(0.05);
    expect(round.all("score").filter(({ gain }) => gain > 0).length).toBeLessThanOrEqual(POINTS.cuts);
  });
});

describe("weightless", () => {
  it("comes with a star once the meter is full, and is longer for what is in the air", () => {
    const length = (hold: number) => {
      const round = table(), star = round.until(isStar);
      expect(round.all("charge").some(({ level }) => level === 1)).toBe(true);
      round.wait(hold);
      round.cut([star]);
      round.wait(0.05);
      expect(round.commands.some((command) => command.kind === "gravity" && !command.on)).toBe(true);
      return round.all("rush").find(({ phase }) => phase === "start")!.seconds;
    };
    expect(length(0.1)).toBeCloseTo(RUSH.seconds);
    expect(length(1.5)).toBeGreaterThan(RUSH.seconds + 2.5 * RUSH.caught);
  });

  it("costs no heart for what still hangs there at the end, and gives one back for a clear sky", () => {
    const play = (clear: boolean) => {
      const round = table(), jelly = round.until(ordinary);
      round.lose(jelly);
      round.wait(0.1);
      round.cut([round.until(isStar)]);
      round.wait(0.05);
      for (let i = 0; i < 600 && !round.all("rush").some(({ phase }) => phase === "end"); i++) {
        if (clear) for (const toss of [...round.air]) if (!toss.hazard) for (let k = 0; k < 4; k++) round.cut([toss]);
        round.wait(FRAME);
      }
      for (const toss of [...round.air]) round.lose(toss);
      round.wait(0.1);
      return round;
    };
    expect(play(true).all("heart")).toMatchObject([{ left: HEARTS }]);
    const missed = play(false);
    expect(missed.all("heart")).toHaveLength(0);
    expect(missed.all("miss")).toHaveLength(1);
  });

  it("ends at once with a burr, which costs no heart then", () => {
    const round = table();
    const star = round.until((toss) => isStar(toss));
    round.cut([star]);
    round.wait(0.5);
    const second = round.until((toss) => isStar(toss) && toss !== star);
    round.cut([second]);
    const burr = round.until(({ hazard }) => hazard, 5);
    round.wait(BURRS.asleep + 0.1);
    round.cut([burr]);
    round.wait(0.05);
    expect(round.all("ouch")).toMatchObject([{ left: HEARTS }]);
    expect(round.all("rush").at(-1)).toMatchObject({ phase: "end" });
    expect(round.commands.filter(({ kind }) => kind === "gravity").at(-1)).toMatchObject({ on: true });
  });

  it("comes again when the star was missed, without costing a heart", () => {
    const round = table(), star = round.until(isStar);
    round.lose(star);
    expect(round.until((toss) => isStar(toss) && toss !== star).id).toBeGreaterThan(star.id);
    expect(round.all("miss")).toHaveLength(0);
  });
});

describe("the first round of somebody new", () => {
  it("tosses the same jelly until it is cut, and takes no heart meanwhile", () => {
    const round = table("first");
    for (let i = 0; i < 6; i++) {
      round.wait(2.5);
      expect(round.air).toHaveLength(1);
      expect(round.air[0]!.mould).toBe("pudding");
      round.lose(round.air[0]!);
    }
    round.wait(1);
    expect(round.all("miss")).toHaveLength(0);
  });

  it("shows a burr alone first, and a star soon", () => {
    const round = table("first");
    round.until(({ hazard }) => hazard);
    expect(round.air).toHaveLength(1);
    round.until(isStar);
    expect(round.game.tally.seconds).toBeLessThan(30);
  });
});

describe("records", () => {
  it("keep the best, also of a day, and survive nonsense in the storage", () => {
    let text: string | null = "{\"best\":{\"score\":\"lots\"},\"days\":7";
    const keep = { read: () => text, write: (next: string) => void (text = next) };
    const tally = { score: 50, seconds: 9, line: 2, sky: 0, rushes: 0, clean: 1, cut: 4, waves: 3 };
    const day = seedOfDay(2026, 12, 23);
    expect(createRecords(keep).best.score).toBe(0);
    expect(createRecords(keep).add("daily", day, tally)).toEqual(["score", "line", "clean"]);
    expect(createRecords(keep).add("main", 1, { ...tally, score: 40 })).toEqual([]);
    const after = createRecords(keep);
    expect(after.bestSeconds).toBe(9);
    expect(createRecords({ read: () => "{\"rounds\":3,\"best\":{\"score\":700}}", write() {} }).bestSeconds).toBeNull();
    expect([after.rounds, after.best.score, after.bestOf("daily", day), after.bestOf("daily", day + 1)]).toEqual([2, 50, 50, 0]);
  });
});

it("fills the meter by what is in the jellies", () => {
  const round = table(), filled = round.until(({ liquid }) => liquid === "cherry");
  round.cut([filled]);
  round.wait(0.05);
  expect(round.all("charge").at(-1)!.level).toBeGreaterThan(METER.start);
});

it("fills the meter with what runs out, once, by whichever cut opens the pocket", () => {
  const round = table(), filled = round.until((toss) => toss.liquid === "cherry" && ordinary(toss)), level = () => round.all("charge").at(-1)!.level;
  const before = level();
  round.cut([filled], 0.1, 0, false);
  round.wait(0.05);
  expect(level()).toBe(before);
  round.cut([filled], 0.3);
  round.wait(0.05);
  expect(level()).toBeCloseTo(before + METER.rough, 6);
  round.cut([filled], 0.3);
  round.wait(0.05);
  expect(level()).toBeCloseTo(before + METER.rough, 6);
  expect(round.all("score").every(({ why }) => why === "cut" || why === "line")).toBe(true);
});

describe("a line", () => {
  const at = { x: 0, y: 0 }, end = { kind: "stroke", time: 0, stroke: 1, phase: "end", at } as const;
  const cut = (id: number) => ({ kind: "cut", time: 0, id, stroke: 1, at, speed: 20, whole: 1, parts: [0.3, 0.7], depth: 1, liquid: null, flavour: "", hazard: false, spills: false, nick: at }) as const;
  /** Frames from the last of these until a line of two jellies is paid. Each list is what happens in a frame. */
  function wait(happens: (one: GameEvent, two: GameEvent) => readonly (readonly GameEvent[])[]): number {
    const game = createRules();
    game.start("main", 3, HALF);
    for (let i = 0; i < 6000; i++) {
      const ids = game.step(FRAME, []).commands.flatMap((command) => (command.kind === "toss" ? [command.toss.id] : []));
      if (ids.length < 2) {
        for (const id of ids) game.step(FRAME, [{ kind: "lost", time: 0, id, wasCut: true, hazard: false }]);
        continue;
      }
      const isPaid = (events: readonly GameEvent[]) => game.step(FRAME, events).events.some((event) => event.kind === "score" && event.why === "line");
      const paid = happens(cut(ids[0]!), cut(ids[1]!)).map(isPaid);
      if (paid.includes(true)) return 0;
      for (let frame = 1; frame < 100; frame++) if (isPaid([])) return frame;
    }
    return Infinity;
  }

  it("is paid as soon as the blade is lifted, also when the last cut comes with that or after it", () => {
    expect(wait((one, two) => [[one], [end, two]])).toBeLessThanOrEqual(6);
    expect(wait((one, two) => [[one], [two, end]])).toBeLessThanOrEqual(6);
    expect(wait((one, two) => [[one], [end], [two]])).toBeLessThanOrEqual(6);
    expect(wait((one, two) => [[end], [one], [two]])).toBeLessThanOrEqual(6);
  });

  it("goes on for a while when the blade stays down", () => {
    const frames = wait((one, two) => [[one], [two]]);
    expect(frames).toBeGreaterThan(15);
    expect(frames).toBeLessThan(30);
  });
});

describe("weightless", () => {
  /** A round in which the star was just cut, and what is there then. */
  function floating(seed: number) {
    const round = table("main", seed);
    round.cut([round.until(isStar)]);
    round.wait(1.2);
    return round;
  }

  it("pays more for each stroke in a row that opens a whole jelly, which pieces do not end but a stroke through nothing does", () => {
    const round = floating(5), gains: number[] = [];
    const cut = (tosses: readonly Toss[]) => {
      const from = round.events.length;
      round.cut(tosses, 0.3);
      round.wait(0.05);
      const found = round.events.slice(from).filter((event): event is Of<"score"> => event.kind === "score" && event.why === "cut").map(({ gain }) => gain);
      gains.push(found.reduce((sum, gain) => sum + gain, 0));
    };
    const next = () => round.air.find(ordinary) ?? round.until(ordinary, 3), first = next();
    cut([first]);
    cut([next()]);
    cut([next()]);
    cut([first]);
    cut([next()]);
    cut([]);
    cut([next()]);
    const [one, two, three, piece, four, nothing, again] = gains;
    expect([two! - one!, three! - one!, piece, four! - one!, nothing, again]).toEqual([RUSH.opens, 2 * RUSH.opens, RUSH.piece, 3 * RUSH.opens, 0, one]);
  });

  it("is told with what was cut in it", () => {
    const round = floating(5);
    let cuts = 0;
    while (!round.all("rush").some(({ phase }) => phase === "end")) {
      const toss = round.air.find(({ hazard }) => !hazard);
      if (toss) round.cut([toss]), cuts++;
      round.wait(0.1);
    }
    const [start, , end] = round.all("rush");
    expect(start!.cuts).toBe(0);
    expect(end!.cuts).toBeGreaterThanOrEqual(cuts - 1);
    expect(end!.cuts).toBeLessThanOrEqual(cuts);
  });
});

it("tells how many the star would catch, for each jelly that comes while it flies", () => {
  const round = table("main", 5);
  round.until(isStar);
  for (const toss of [...round.air]) if (!isStar(toss)) round.cut([toss]);
  round.wait(2);
  const holds = round.all("hold").map(({ count }) => count);
  expect(holds.length).toBeGreaterThan(1);
  expect(holds).toEqual(holds.map((_, i) => holds[0]! + i));
});

describe("somebody new", () => {
  const start = (score: number, mode = "main") => table(mode, 5, createRules(used(score)));

  it("loses nothing before three were cut, and has a fuller meter, while a round usually brings less than a thousand points", () => {
    for (const [score, helps] of [[NEW.score - 1, true], [NEW.score, false]] as const) {
      const round = start(score);
      round.lose(round.until(ordinary, 5));
      round.wait(2);
      expect(round.all("miss")).toHaveLength(helps ? 0 : 1);
      expect(round.all("charge")[0]!.level).toBe(helps ? NEW.meter : METER.start);
    }
    // Beside the liquid, so that no star comes, after which falling costs nothing either.
    const round = start(0);
    for (let cuts = 0; cuts <= NEW.cuts; ) {
      round.wait(0.05);
      const toss = round.air.find(({ hazard }) => !hazard);
      if (toss && ++cuts <= NEW.cuts) round.cut([toss], 0.3, 0, false);
      else if (toss) round.lose(toss);
    }
    round.wait(0.1);
    expect(round.all("miss")).toHaveLength(1);
  });
});

it("brings the star nearer with a line, more with a longer one, but not while nothing falls", () => {
  const fills = (many: number) => {
    const round = table("main", 3);
    round.until((toss) => ordinary(toss) && round.air.filter(ordinary).length >= many);
    const level = () => round.all("charge").at(-1)!.level, before = level();
    round.cut(round.air.filter(ordinary).slice(0, many), 0.3, 0, false);
    round.wait(0.4);
    return level() - before;
  };
  expect(fills(1)).toBe(0);
  expect(fills(2)).toBeCloseTo(METER.line, 6);
  const round = table("main", 5);
  round.cut([round.until(isStar)]);
  round.wait(1.2);
  round.cut(round.air.filter(ordinary).slice(0, 2), 0.3, 0, false);
  round.wait(0.4);
  expect(round.all("combo").length).toBeGreaterThan(0);
  expect(round.all("charge").at(-1)!.level).toBe(0);
});

it("starts warmer for who has earned it, but not in the round of the day", () => {
  const heat = (score: number, mode = "main") => {
    const round = table(mode, 5, createRules(used(score)));
    round.wait(0.05);
    return round.all("heat")[0]!.level;
  };
  expect(heat(NEW.score)).toBe(0);
  expect(heat(WARM.from)).toBeGreaterThan(0);
  expect(heat(5000)).toBeGreaterThan(heat(WARM.from));
  expect(heat(90000)).toBe(WARM.most / HEAT.waves);
  expect(heat(90000, "daily")).toBe(0);
});

it("counts only the first round of a day, and shows the last seven days", () => {
  let text = "{\"days\":{\"20261230\":900}}";
  const keep = { read: () => text, write: (next: string) => void (text = next) }, day = seedOfDay(2027, 1, 2);
  const tally = { score: 500, seconds: 9, line: 3, sky: 0, rushes: 0, clean: 0, cut: 0, waves: 0 };
  expect(table("daily", day, createRules(keep)).game.isPractice).toBe(false);
  expect(createRecords(keep).dayOf(day)).toBeNull();
  expect(createRecords(keep).add("daily", day, tally)).toEqual(["score", "line"]);
  // More points and a longer line, but it is practice.
  expect(createRecords(keep).add("daily", day, { ...tally, score: 800, line: 5 })).toEqual([]);
  const after = createRecords(keep);
  expect([after.dayOf(day), after.bestOf("daily", day), after.best.score, after.best.line, after.rounds]).toEqual([500, 500, 500, 3, 2]);
  expect(after.weekOf(day).map(({ score }) => score)).toEqual([null, null, null, 900, null, null, 500]);
  expect(after.weekOf(day).map(({ seed }) => seed)).toEqual([20261227, 20261228, 20261229, 20261230, 20261231, 20270101, 20270102]);
  expect(table("daily", day, createRules(keep)).game.isPractice).toBe(true);
  expect(table("main", day, createRules(keep)).game.isPractice).toBe(false);
});

it("knows what somebody usually makes from the last three ordinary rounds", () => {
  let text: string | null = null;
  const records = () => createRecords({ read: () => text, write: (next) => void (text = next) });
  const play = (score: number, mode = "main") => void records().add(mode, 7, { score, seconds: 9, line: 0, sky: 0, rushes: 0, clean: 0, cut: 0, waves: 0 });
  expect(records().usual).toBeNull();
  // The first round, with its lessons, is another game.
  play(4000, "first");
  expect(records().usual).toBeNull();
  play(500);
  // One lucky round, also of a day, changes nothing.
  play(3000);
  play(9000, "daily");
  expect(records().usual).toBe(500);
  play(400);
  expect(records().usual).toBe(500);
  play(5000);
  play(6000);
  expect(records().usual).toBe(5000);
  // From before that was kept, and nonsense.
  expect(createRecords({ read: () => "{\"best\":{\"score\":3000}}", write() {} }).usual).toBe(3000);
  expect(createRecords({ read: () => "{\"last\":[\"x\",null,-4,2]}", write() {} }).usual).toBe(0);
});

it("sends the next wave as soon as the picture is empty", () => {
  const round = table();
  round.until(ordinary);
  round.wait(0.8);
  const waves = round.game.waves.length;
  for (const toss of [...round.air]) if (!toss.hazard) round.cut([toss]);
  round.wait(0.1);
  expect(round.game.waves.length).toBe(waves + 1);
});
