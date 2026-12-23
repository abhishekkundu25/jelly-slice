import { describe, expect, test } from "vitest";
import { SurfaceKind, type MouldId } from "../src/core/types.ts";
import type { GameEvent, Spot, Toss } from "../src/game/contract.ts";
import { CORES } from "../src/geometry/index.ts";
import { JellyArena, type Scene } from "../src/arena/index.ts";
import { EYE } from "../src/arena/feel.ts";
import { Keeper } from "../src/liquid/keeper.ts";
import { HELLO, type Answer } from "../src/liquid/messages.ts";
import { RemoteLiquids, type Line } from "../src/liquid/remote.ts";

const FRAME = 1 / 60;
const nobody: Scene = { addBody() {}, updateBody() {}, removeBody() {}, setLiquids() {} };
function arenaOf(): JellyArena {
  const arena = new JellyArena(nobody);
  arena.cutTime = Infinity;
  return arena;
}
/** One whose liquid has a worker, which is always ready in the next frame. `hear` brings its answers. */
function arenaWithWorker(): { readonly arena: JellyArena; hear(): void } {
  const answers: Answer[] = [];
  let line: Line | null = null;
  const liquids = new RemoteLiquids(["honey", "cherry", "raspberry"], (names) => {
    const keeper = new Keeper(names, false, (answer, transfer) => void answers.push(structuredClone(answer, { transfer })));
    return (line = { send: (mail, transfer) => keeper.take(structuredClone(mail, { transfer })), onAnswer: null, onEnd: null, close() {} });
  });
  const arena = new JellyArena(nobody, liquids);
  arena.cutTime = Infinity;
  let isReady = false;
  return {
    arena,
    hear() {
      if (line && !isReady) isReady = true, line.onAnswer?.(HELLO);
      for (const answer of answers.splice(0)) line!.onAnswer?.(answer);
    },
  };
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

  test("the star shows its five points all the way, and still tumbles", () => {
    const leans: number[] = [];
    for (let id = 1; id <= 12; id++) {
      const arena = arenaOf(), tips: number[] = [];
      arena.do({ kind: "toss", toss: toss(37 * id, { mould: "star", flavour: "rainbow", peak: { x: 0, y: 2.5 }, spin: 0.25 }) });
      for (let i = 0; i < 90; i++) {
        arena.step(FRAME);
        const [star] = arena.pieces.values();
        if (!star) continue;
        // The way across its two flat sides, from their middles. Both are flat, so that is where they look.
        const { state: { shape: { surface: { rest } } }, surface: { position } } = star, sides = [[0, 0, 0, 0], [0, 0, 0, 0]];
        const high = Math.max(...rest.filter((_, k) => k % 3 === 1));
        for (let k = 0; k < rest.length; k += 3) {
          const side = rest[k + 1]! > 0.8 * high ? sides[0]! : rest[k + 1]! < 0.2 * high ? sides[1]! : null;
          if (side) (side[0]! += position[k]!), (side[1]! += position[k + 1]!), (side[2]! += position[k + 2]!), side[3]!++;
        }
        const [a, b] = sides.map(([x, y, z, many]) => [x! / many!, y! / many!, z! / many!]) as [number[], number[]], way = a.map((v, k) => v - b[k]!);
        tips.push(Math.acos(Math.abs(way[2]!) / Math.hypot(...way)));
      }
      expect(Math.max(...tips)).toBeLessThan(0.85);
      leans.push(Math.max(...tips) - Math.min(...tips));
    }
    expect(Math.min(...leans)).toBeGreaterThan(0.05);
  });

  test("looks the same in every layer, and those that cross do not run into each other", () => {
    const arena = arenaOf();
    for (let i = 0; i < 5; i++) arena.do({ kind: "toss", toss: toss(i, { mould: "dome", spin: 0, size: 0.8 }) });
    for (let i = 0; i < 60; i++) {
      arena.step(FRAME);
      const all = [...arena.pieces.values()].map(({ state: { middle: [x, y, z] } }) => ({ x: (x * EYE) / (EYE - z), y: (y * EYE) / (EYE - z), z }));
      for (const one of all) expect(Math.hypot(one.x - all[0]!.x, one.y - all[0]!.y)).toBeLessThan(0.03);
      const depths = all.map(({ z }) => z).sort((a, b) => a - b);
      for (let k = 1; k < depths.length; k++) expect(depths[k]! - depths[k - 1]!).toBeGreaterThan(1.2);
    }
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

  test("misses nothing that it goes through, whatever the rate of the mouse and the speed of both", () => {
    const random = randomOf(3);
    for (let round = 0; round < 150; round++) {
      const arena = arenaOf(), fast = 14 * random();
      arena.do({ kind: "toss", toss: toss(round, { mould: MOULDS[round % 12]!, size: 0.6 + 0.6 * random(), from: { x: -fast / 2, y: -6 }, peak: { x: fast / 2, y: 3 * random() } }) });
      play(arena, 0.55 + 0.6 * random());
      // Straight through the middle of where it will be when the blade is there.
      const { x, y } = middleOf(arena), { drift } = [...arena.pieces.values()][0]!.state;
      const frames = 1 + Math.floor(6 * random()), each = Math.floor(5 * random()), angle = 2 * Math.PI * random(), long = 3 + 3 * random();
      const at = (t: number): Spot => ({ x: x + drift[0]! * frames * FRAME * 0.5 + long * (t - 0.5) * 2 * Math.cos(angle), y: y + drift[1]! * frames * FRAME * 0.5 + long * (t - 0.5) * 2 * Math.sin(angle) });
      const events: GameEvent[] = [];
      arena.stroke("start", at(0));
      for (let f = 0; f < frames; f++) {
        // Now and then the mouse says nothing for a frame.
        if (each > 0 || f % 2 === 1) for (let k = 1; k <= Math.max(1, each); k++) arena.stroke("move", at((f + k / Math.max(1, each)) / frames));
        if (f === frames - 1) arena.stroke("end", at(1));
        events.push(...arena.step(FRAME));
      }
      events.push(...arena.step(FRAME));
      expect(events.filter(({ kind }) => kind === "cut").length, `round ${round}`).toBeGreaterThanOrEqual(1);
    }
  });

  test("cuts five in two frames, and pieces again on the way back", () => {
    const arena = arenaOf();
    for (let i = 0; i < 5; i++) arena.do({ kind: "toss", toss: toss(i + 1, { size: 0.7, from: { x: 2.6 * (i - 2), y: -6 }, peak: { x: 2.6 * (i - 2), y: 1 } }) });
    play(arena, 1.1);
    const { y } = middleOf(arena), events: GameEvent[] = [];
    arena.stroke("start", { x: -7, y });
    arena.stroke("move", { x: 0.5, y });
    events.push(...arena.step(FRAME));
    arena.stroke("move", { x: 7, y });
    events.push(...arena.step(FRAME));
    const first = events.filter(({ kind }) => kind === "cut");
    expect(new Set(first.map((event) => event.kind === "cut" && event.id)).size).toBe(5);
    expect(first).toHaveLength(5);
    arena.stroke("move", { x: 7, y: y + 0.35 });
    arena.stroke("move", { x: -7, y: y + 0.35 });
    const back = arena.step(FRAME).filter(({ kind }) => kind === "cut");
    expect(back.length).toBeGreaterThanOrEqual(3);
    expect(back.every((event) => event.kind === "cut" && event.depth > 1 && event.whole < 1)).toBe(true);
  });

  test("keeps strokes apart that follow each other faster than frames, or than a slow machine cuts", () => {
    for (const cutTime of [Infinity, 0]) {
      const arena = arenaOf(), events: GameEvent[] = [];
      arena.cutTime = cutTime;
      for (let i = 0; i < 4; i++) arena.do({ kind: "toss", toss: toss(i + 1, { size: 0.7, spin: 0, from: { x: 3 * (i - 1.5), y: -6 }, peak: { x: 3 * (i - 1.5), y: 1 } }) });
      play(arena, 1.1);
      const { y } = middleOf(arena);
      // Two strokes through two jellies each, and the hand goes over a third one in between.
      for (const [from, to] of [[-6.5, -0.3], [6.5, 0.3]] as const) {
        arena.stroke("start", { x: from, y });
        arena.stroke("move", { x: (from + to) / 2, y });
        arena.stroke("end", { x: to, y });
      }
      for (let i = 0; i < 6; i++) events.push(...arena.step(FRAME));
      const cuts = events.flatMap((event) => (event.kind === "cut" ? [[event.id, event.stroke, event.depth]] : []));
      expect(cuts.sort((a, b) => a[0]! - b[0]!)).toEqual([[1, 1, 1], [2, 1, 1], [3, 2, 1], [4, 2, 1]]);
    }
  });

  test("cuts at the rim, but a touch and a slow blade do not", () => {
    const stroke = (from: Spot, to: Spot, frames: number): number => {
      const arena = hanging({ mould: "dome", spin: 0 });
      const { x, y } = middleOf(arena), at = (t: number): Spot => ({ x: x + from.x + (to.x - from.x) * t, y: y + from.y + (to.y - from.y) * t });
      arena.stroke("start", at(0));
      let cuts = 0;
      for (let f = 1; f <= frames; f++) {
        arena.stroke(f === frames ? "end" : "move", at(f / frames));
        cuts += arena.step(FRAME).filter(({ kind }) => kind === "cut").length;
      }
      return cuts + arena.step(FRAME).filter(({ kind }) => kind === "cut").length;
    };
    const { reach } = [...hanging({ mould: "dome", spin: 0 }).pieces.values()][0]!.state;
    expect(stroke({ x: -4, y: 0 }, { x: 4, y: 0 }, 5)).toBe(1);
    expect(stroke({ x: -4, y: reach + 0.6 }, { x: 4, y: reach + 0.6 }, 5)).toBe(0);
    // Ends just inside.
    expect(stroke({ x: -4, y: 0 }, { x: -0.92, y: 0 }, 5)).toBe(0);
    // Two metres in a second.
    expect(stroke({ x: -0.5, y: 0 }, { x: 0.5, y: 0 }, 30)).toBe(0);
  });

  test("is met by a jelly while it rests for a moment, but not when it has rested for long", () => {
    const meet = (rest: number): number => {
      const arena = arenaOf(), peak = { x: 1, y: 1.8 };
      arena.do({ kind: "toss", toss: toss(1, { from: { x: -7, y: -4 }, peak }) });
      let cuts = 0;
      // It takes a second to its peak, and is 1 wide.
      play(arena, 0.82 - rest);
      arena.stroke("start", { x: 1, y: 6 });
      arena.stroke("move", peak);
      for (let t = 0; t < rest + 0.6; t += FRAME) cuts += arena.step(FRAME).filter(({ kind }) => kind === "cut").length;
      return cuts;
    };
    expect(meet(0)).toBe(1);
    expect(meet(0.5)).toBe(0);
  });

  test("tells whether it has opened the pocket, and where the cut is when the blade only went over the rim", () => {
    const cutAt = (part: number) => {
      const arena = hanging({ mould: "cube", liquid: "cherry", spin: 0 }), { x, y } = middleOf(arena), { position: p } = [...arena.pieces.values()][0]!.surface;
      let top = -Infinity;
      for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i]!);
      arena.stroke("start", { x: x - 4, y: y + part * (top - y) });
      arena.stroke("move", { x: x + 4, y: y + part * (top - y) });
      const [cut] = arena.step(FRAME).filter((event) => event.kind === "cut"), blade = y + part * (top - y);
      return { ...cut!, blade };
    };
    const middle = cutAt(0), rim = cutAt(1.02);
    expect(middle.spills).toBe(true);
    expect(middle.nick).toEqual(middle.at);
    expect(rim.spills).toBe(false);
    expect(rim.at.y).toBeCloseTo(rim.blade, 1);
    expect(rim.blade - rim.nick.y).toBeGreaterThan(0.2);
  });

  test("tells once of a jelly that a slow blade is over, before it cuts that", () => {
    const arena = hanging({ mould: "dome", spin: 0 }), { x, y } = middleOf(arena), kinds: string[] = [];
    arena.stroke("start", { x: x - 2, y });
    for (let i = 1; i <= 40; i++) {
      arena.stroke("move", { x: x - 2 + 0.1 * i, y });
      for (const event of arena.step(FRAME)) if (event.kind === "touch" || event.kind === "cut") kinds.push(event.kind);
    }
    expect(kinds).toEqual(["touch", "cut"]);
  });

  test("bursts what is too small to be cut, and answers every stroke", () => {
    const arena = arenaOf();
    arena.do({ kind: "gravity", on: false });
    arena.do({ kind: "toss", toss: toss(1, { mould: "cube", from: { x: 0, y: -1 }, peak: { x: 0, y: 0 } }) });
    play(arena, 1);
    let bursts = 0;
    for (let i = 0; i < 60; i++) {
      const piece = [...arena.pieces.values()].filter(({ fades }) => fades === Infinity).sort((a, b) => a.share - b.share)[0];
      if (!piece) break;
      const { middle: [x, y, z] } = piece.state, near = EYE / (EYE - z), angle = i;
      arena.stroke("start", { x: x * near - 3 * Math.cos(angle), y: y * near - 3 * Math.sin(angle) });
      arena.stroke("end", { x: x * near + 3 * Math.cos(angle), y: y * near + 3 * Math.sin(angle) });
      const events = arena.step(FRAME);
      expect(events.some(({ kind }) => kind === "cut" || kind === "burst")).toBe(true);
      bursts += events.filter(({ kind }) => kind === "burst").length;
      play(arena, 0.1);
      if (piece.share < 0.05) expect(arena.pieces.has(piece.state.id)).toBe(false);
    }
    expect(bursts).toBeGreaterThan(3);
  });

  test("finds a burr smaller than one sees it", () => {
    const hits = (hazard: boolean): boolean[] => [0, 0.45, 0.7, 1.15].map((part) => {
      const arena = hanging({ mould: "burr", hazard }), { x, y } = middleOf(arena), { state } = [...arena.pieces.values()][0]!, reach = (state.reach * EYE) / (EYE - state.middle[2]);
      arena.stroke("start", { x: x - 4, y: y + part * reach });
      arena.stroke("move", { x: x + 4, y: y + part * reach });
      return arena.step(FRAME).some(({ kind }) => kind === "cut");
    });
    expect(hits(false)).toEqual([true, true, true, false]);
    expect(hits(true)).toEqual([true, true, false, false]);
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

/** The longest edge of a triangle in the surface of loose liquid. */
function longest({ liquids: { film } }: JellyArena): number {
  if (!film) return 0;
  const { vertices, indices, block } = film.mesh, place = new Float32Array(block, 0, 3 * vertices), index = new Uint32Array(block, 28 * vertices, indices);
  let most = 0;
  for (let i = 0; i < indices; i++) {
    const a = 3 * index[i]!, b = 3 * index[i % 3 === 2 ? i - 2 : i + 1]!;
    most = Math.max(most, Math.hypot(place[a]! - place[b]!, place[a + 1]! - place[b + 1]!, place[a + 2]! - place[b + 2]!));
  }
  return most;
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

describe("weightless", () => {
  const six = (arena: JellyArena) => [-4, 0, 4].forEach((x, i) => [2, -1].forEach((y, k) => arena.do({ kind: "toss", toss: toss(1 + i + 3 * k, { size: 0.8, from: { x, y: -6 }, peak: { x, y } }) })));

  test("a toss goes to its peak within a second and hangs there", () => {
    const arena = arenaOf();
    arena.do({ kind: "gravity", on: false });
    arena.do({ kind: "toss", toss: toss(1, { from: { x: -3, y: -6 }, peak: { x: 2, y: 1 } }) });
    play(arena, 1);
    expect(Math.hypot(middleOf(arena).x - 2, middleOf(arena).y - 1)).toBeLessThan(0.45);
    play(arena, 4);
    expect(Math.hypot(middleOf(arena).x - 2, middleOf(arena).y - 1)).toBeLessThan(0.1);
  });

  test("nothing leaves the picture, however often it is cut, and all of it falls afterwards", () => {
    const arena = arenaOf(), random = randomOf(9);
    arena.do({ kind: "gravity", on: false });
    six(arena);
    play(arena, 1);
    let cuts = 0, gone = 0;
    for (let i = 0; i < 25; i++) {
      const x = 5 * (random() - 0.5), y = 4 * (random() - 0.5), angle = 7 * random();
      arena.stroke("start", { x: x - 6 * Math.cos(angle), y: y - 6 * Math.sin(angle) });
      arena.stroke("end", { x: x + 6 * Math.cos(angle), y: y + 6 * Math.sin(angle) });
      const events = play(arena, 0.15);
      cuts += kinds(events).filter((kind) => kind === "cut").length;
      gone += kinds(events).filter((kind) => kind === "lost").length;
      // Only what was cut goes, to make room.
      expect(events.some((event) => event.kind === "lost" && !event.wasCut)).toBe(false);
    }
    expect(cuts).toBeGreaterThan(20);
    const rest = play(arena, 1.5);
    for (const { state: { middle: [x, y, z] } } of arena.pieces.values()) {
      expect(Math.abs((x * EYE) / (EYE - z))).toBeLessThan(arena.half.x);
      expect(Math.abs((y * EYE) / (EYE - z))).toBeLessThan(arena.half.y);
    }
    gone += kinds(rest).filter((kind) => kind === "lost").length;
    arena.do({ kind: "gravity", on: true });
    expect(gone + kinds(play(arena, 4)).filter((kind) => kind === "lost").length).toBe(6);
  });
});

describe("a rehearsal", () => {
  test("leaves nothing behind, and ends when somebody plays", async () => {
    const { arena, hear } = arenaWithWorker();
    let drawn = 0;
    const end = arena.rehearse(() => void drawn++);
    expect(drawn).toBeGreaterThan(1);
    expect(arena.step(FRAME)).toEqual([]);
    arena.do({ kind: "toss", toss: toss(3) });
    expect(arena.pieces.size).toBe(0);
    await end;
    hear();
    expect(arena.step(FRAME).map(({ kind }) => kind)).toEqual(["tossed"]);
    expect(arena.pieces.size).toBe(1);
    expect(arena.time).toBeCloseTo(FRAME, 5);
    expect(arena.liquids.volume).toBe(0);
  });
});

describe("a burr", () => {
  const burr = (id: number, more: Partial<Toss> = {}) => toss(id, { mould: "burr", hazard: true, size: 0.9, ...more });

  test("is in front of everything, also of a giant", () => {
    const arena = arenaOf();
    for (let i = 0; i < 6; i++) arena.do({ kind: "toss", toss: toss(i, { size: 2, mould: "pudding" }) });
    for (const id of [10, 11]) arena.do({ kind: "toss", toss: burr(id) });
    play(arena, 0.8);
    const depths = (hazard: boolean): number[] => {
      let low = Infinity, high = -Infinity;
      for (const { jelly, surface: { position: p } } of arena.pieces.values()) if (jelly.toss.hazard === hazard) for (let i = 2; i < p.length; i += 3) (low = Math.min(low, p[i]!)), (high = Math.max(high, p[i]!));
      return [low, high];
    };
    expect(depths(true)[0]!).toBeGreaterThan(depths(false)[1]!);
  });

  test("burns out when gravity goes off, and none that has left comes back or is still to come", () => {
    const arena = arenaOf();
    arena.do({ kind: "toss", toss: burr(1, { peak: { x: -3, y: -3.5 } }) });
    arena.do({ kind: "toss", toss: burr(2, { delay: 0.5 }) });
    arena.do({ kind: "toss", toss: burr(3, { delay: 1.6 }) });
    arena.do({ kind: "toss", toss: toss(4, { delay: 0.6 }) });
    play(arena, 1.25);
    arena.do({ kind: "gravity", on: false });
    const events = play(arena, 0.5);
    expect(events.flatMap((event) => (event.kind === "lost" ? [event.id] : [])).sort()).toEqual([1, 2, 3]);
    expect([...arena.pieces.values()].map(({ jelly }) => jelly.toss.id)).toEqual([4]);
    play(arena, 1);
    expect(arena.pieces.size).toBe(1);
  });

  test("falls to pieces that are gone soon and do no harm", () => {
    const arena = hanging({ mould: "burr", hazard: true }), { x, y } = middleOf(arena);
    const events: GameEvent[] = [];
    for (let i = 0; i < 4; i++) {
      arena.stroke("start", { x: x - 4, y: y + 0.1 * i });
      arena.stroke("end", { x: x + 4, y: y + 0.1 * i });
      events.push(...play(arena, 0.12));
    }
    expect(events.filter(({ kind }) => kind === "cut")).toHaveLength(1);
    expect(arena.pieces.size).toBe(0);
  });
});

describe("time", () => {
  test("stands still for a frame of no time, and changes at once or slowly", () => {
    const arena = hanging({ liquid: "cherry" }), before = middleOf(arena);
    arena.do({ kind: "time", pace: 0, over: 0 });
    for (const dt of [0, FRAME, 0]) arena.step(dt);
    expect(middleOf(arena)).toEqual(before);
    const { time } = arena;
    arena.do({ kind: "time", pace: 0.5, over: 0 });
    play(arena, 0.5);
    expect(arena.time - time).toBeCloseTo(0.25, 2);
    arena.do({ kind: "time", pace: 1, over: 1 });
    play(arena, 1);
    expect(arena.time - time).toBeCloseTo(1, 1);
    expect(Number.isFinite(middleOf(arena).y)).toBe(true);
  });

  test("a wobble lasts as long in slow motion", () => {
    const height = (pace: number, after: number): number => {
      const arena = arenaOf();
      arena.do({ kind: "gravity", on: false });
      arena.do({ kind: "toss", toss: toss(1, { spin: 0 }) });
      arena.do({ kind: "time", pace, over: 0 });
      play(arena, after / pace);
      return [...arena.pieces.values()][0]!.state.reach;
    };
    for (const after of [0.1, 0.25, 0.5]) expect(height(0.1, after)).toBeCloseTo(height(1, after), 1);
  });
});

describe("a long game", () => {
  test.each([1, 2, 3])("stays sound, seed %i", (seed) => {
    const arena = arenaOf(), alive = new Set<number>();
    let cuts = 0;
    for (const { events } of swiper(arena, seed, 40)) {
      for (const event of events) {
        if (event.kind === "tossed") alive.add(event.id);
        // What had not come yet when gravity changed never comes.
        if (event.kind === "lost") expect(alive.delete(event.id) || !event.wasCut).toBe(true);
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

  test("keeps nothing of what is gone", () => {
    const { arena, hear } = arenaWithWorker();
    for (const _ of swiper(arena, 8, 30)) hear();
    arena.do({ kind: "time", pace: 1, over: 0 });
    arena.do({ kind: "gravity", on: true });
    for (let i = 0; i < 400; i++) arena.step(FRAME), hear();
    expect(arena.pieces.size).toBe(0);
    expect(arena.flight.bodies.size).toBe(0);
    expect(arena.liquids.volume).toBeCloseTo(0, 5);
    // Every list in the liquids, however private.
    for (const [name, list] of Object.entries(arena.liquids)) {
      const size = list instanceof Map || list instanceof Set ? list.size : Array.isArray(list) ? list.length : 0;
      expect(size, name).toBeLessThanOrEqual(64);
    }
  }, 60_000);

  test("goes on when the worker of the liquid dies", () => {
    const { arena, hear } = arenaWithWorker();
    let time = 0;
    for (const step of swiper(arena, 4, 20)) {
      hear();
      if (time < 10 && step.time >= 10) (arena.liquids as unknown as { end(): void }).end();
      time = step.time;
      expect(Number.isFinite(arena.liquids.volume)).toBe(true);
    }
    expect(arena.liquids.isAway).toBe(false);
  }, 60_000);

  test("draws no liquid across the picture, and forgets what has left it", () => {
    const { arena, hear } = arenaWithWorker();
    let most = 0;
    for (const { time } of swiper(arena, 5, 40)) {
      if (time < 30) {
        const long = longest(arena);
        expect(long).toBeLessThan(0.4);
        most = Math.max(most, long);
      } else if (time < 30 + FRAME) arena.do({ kind: "clear" });
      hear();
    }
    expect(most).toBeGreaterThan(0);
  }, 60_000);
});

describe("what comes later", () => {
  /** How much the faces of a first cut across look at the eye after so many seconds: 1 straight at it, 0 from the side. */
  function facing(flavour: string, seconds: number): number {
    const arena = hanging({ mould: "cube", flavour, spin: 0 }), { x, y } = middleOf(arena);
    arena.stroke("start", { x: x - 3, y });
    arena.stroke("end", { x: x + 3, y });
    play(arena, seconds);
    let sum = 0, count = 0;
    for (const { state: { shape }, surface: { normal } } of arena.pieces.values())
      shape.surface.kind.forEach((kind, i) => {
        if (kind !== SurfaceKind.Skin) (sum += normal[3 * i + 2]!), count++;
      });
    return sum / count;
  }

  test("halves whose colours only show in the cut turn it to the eye, and others fly as ever", () => {
    expect(facing("candy", 0.45)).toBeGreaterThan(0.5);
    expect(Math.abs(facing("lime", 0.45))).toBeLessThan(0.25);
  });

  test("each mould flies, comes apart and lets go of its liquid beside all others", () => {
    const { arena, hear } = arenaWithWorker(), moulds = Object.keys(CORES) as MouldId[];
    moulds.forEach((mould, i) => {
      arena.do({ kind: "toss", toss: toss(i + 1, { mould, liquid: "honey", hazard: mould === "burr" }) });
      for (let t = 0; t < 40; t++) arena.step(FRAME), hear();
      const events: GameEvent[] = [], { state: { middle: [x, y, z] } } = [...arena.pieces.values()].find(({ jelly }) => jelly.toss.id === i + 1)!, near = EYE / (EYE - z);
      arena.stroke("start", { x: x * near - 3, y: y * near });
      arena.stroke("end", { x: x * near + 3, y: y * near });
      for (let t = 0; t < 40; t++) events.push(...arena.step(FRAME)), hear();
      const cut = events.find((event) => event.kind === "cut" && event.id === i + 1);
      expect(cut, mould).toMatchObject({ liquid: CORES[mould].length ? "honey" : null });
      for (const { surface } of arena.pieces.values()) expect(surface.position.every(Number.isFinite), mould).toBe(true);
    });
  });
});
