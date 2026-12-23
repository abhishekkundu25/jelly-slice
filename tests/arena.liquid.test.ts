import { describe, expect, test } from "vitest";
import { JellyArena } from "../src/arena/index";
import { CAST, type Kind } from "../src/game/cast";
import type { LiquidId, Spot } from "../src/game/contract";
import { fieldOf, radiusOf } from "../src/game/field";
import { SIZE } from "../src/game/tuning";
import type { Liquids } from "../src/liquid";
import { Keeper } from "../src/liquid/keeper";
import type { Level } from "../src/liquid/loose";
import { HELLO, type Answer } from "../src/liquid/messages";
import { RemoteLiquids, type Line } from "../src/liquid/remote";

const FRAME = 1 / 60, SCREENS: Record<string, Spot> = { upright: { x: 4.05, y: 8.77 }, wide: { x: 7.18, y: 4.49 } };
/** Particles nearer than this many gaps are one lump. The mesh joins them as well. */
const JOINED = 1.6;

/** Volumes of the lumps of loose liquid, the largest first. */
function lumpsOf({ loose: { count, place, volume, gap } }: Liquids): number[] {
  const next = Array.from({ length: count }, (_, i) => i), rootOf = (i: number): number => (next[i] === i ? i : (next[i] = rootOf(next[i]!)));
  const apart = (i: number, j: number) => Math.hypot(...[0, 1, 2].map((k) => place[3 * i + k]! - place[3 * j + k]!));
  for (let i = 0; i < count; i++) for (let j = 0; j < i; j++) if (Math.abs(place[3 * i]! - place[3 * j]!) < JOINED * gap && apart(i, j) < JOINED * gap) next[rootOf(i)] = rootOf(j);
  const sums = new Map<number, number>();
  for (let i = 0; i < count; i++) sums.set(rootOf(i), (sums.get(rootOf(i)) ?? 0) + volume[i]!);
  return [...sums.values()].sort((a, b) => b - a);
}

/** Cuts jellies side by side in one stroke near the top of their way, and looks at their liquid `after` so many seconds of the game. */
function cutOpen({ half, kind, liquid, pace, after, jellies = 1, isSlow = false }: { half: Spot; kind: Kind; liquid: LiquidId; pace: number; after: number; jellies?: number; isSlow?: boolean }) {
  const answers: Answer[] = [];
  let line!: Line, keeper!: Keeper;
  const remote = new RemoteLiquids(["honey", "cherry", "raspberry"], (names) => {
    keeper = new Keeper(names, false, (answer, transfer) => void answers.push(structuredClone(answer, { transfer })));
    return (line = { send: (mail, transfer) => keeper.take(structuredClone(mail, { transfer })), onAnswer: null, onEnd: null, close() {} });
  });
  const arena = new JellyArena({ addBody() {}, updateBody() {}, removeBody() {}, setLiquids() {} }, remote), first = () => arena.pieces.values().next().value!.state;
  arena.cutTime = Infinity;
  arena.resize(half);
  if (isSlow) remote.grain = { ...remote.grain!, scale: 1.25 * remote.grain!.scale, most: 800 } satisfies Level;
  const step = () => {
    arena.step(FRAME);
    for (const answer of answers.splice(0)) line.onAnswer!(answer);
  };
  const radius = radiusOf(fieldOf(half), kind) * half.y;
  for (let k = 0; k < jellies; k++) {
    const x = Math.min(2 * radius, half.x / 2) * (k - (jellies - 1) / 2);
    arena.do({ kind: "toss", toss: { id: k + 1, mould: "pudding", flavour: CAST[kind].flavours[0]!, liquid, size: radius / SIZE.mould.pudding, from: { x, y: -1.3 * half.y }, peak: { x, y: 0.45 * half.y }, spin: 0.08, hazard: false, delay: 0 } });
  }
  arena.step(FRAME);
  line.onAnswer!(HELLO);
  while (first().drift[1] > 2) step();
  arena.do({ kind: "time", pace, over: 0 });
  const full = remote.volume, [, y] = first().middle, start = arena.time;
  arena.stroke("start", { x: -2 * jellies * radius, y: y - 0.3 });
  arena.stroke("end", { x: 2 * jellies * radius, y: y + 0.3 });
  while (arena.time < start + after) step();
  const { liquids } = keeper as unknown as { liquids: Liquids }, lumps = lumpsOf(liquids);
  return { kept: liquids.volume / full, lumps, main: lumps.slice(0, 2 * jellies).reduce((sum, a) => sum + a, 0) / lumps.reduce((sum, a) => sum + a, 0) };
}

describe.each(Object.entries(SCREENS))("on a screen that is %s", (_, half) => {
  describe.each(["giant", "plain"] as const)("the liquid of a %s jelly", (kind) => {
    describe.each(["honey", "cherry", "raspberry"] as const)("with %s", (liquid) => {
      test.each([["at the pace of play", 0.84], ["in slow motion", 0.3]])("comes out as one mass %s", (_, pace) => {
        const { kept, lumps, main } = cutOpen({ half, kind, liquid, pace, after: 0.15 });
        expect(kept).toBeGreaterThan(0.8);
        expect(main).toBeGreaterThan(0.88);
        expect(lumps.length).toBeLessThan(30);
      });
    });
  });

  test("a giant keeps its honey together when there are only few particles", () => {
    const { kept, lumps, main } = cutOpen({ half, kind: "giant", liquid: "honey", pace: 0.84, after: 0.15, isSlow: true });
    expect(kept).toBeGreaterThan(0.8);
    expect(main).toBeGreaterThan(0.95);
    expect(lumps.length).toBeLessThan(15);
  });

  test("jellies that come open together do not burst into crumbs for want of particles", () => {
    const { kept, lumps, main } = cutOpen({ half, kind: "giant", liquid: "honey", pace: 0.84, after: 0.15, jellies: 3 });
    // What there is no room for is lost, but what is there holds together.
    expect(kept).toBeGreaterThan(0.25);
    expect(main).toBeGreaterThan(0.95);
    expect(lumps.length).toBeLessThan(30);
  });
});
