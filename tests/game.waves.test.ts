import { describe, expect, it } from "vitest";
import { CAST } from "../src/game/cast.ts";
import type { GameEvent, Spot, Toss } from "../src/game/contract.ts";
import { createDirector, type Wave } from "../src/game/director.ts";
import { schedule } from "../src/game/fair.ts";
import { fieldOf, pathOf, type Field, type Path } from "../src/game/field.ts";
import { createFlatArena } from "../src/game/flat.ts";
import { createPlayer, createScribbler, SKILLS, type SkillId } from "../src/game/players.ts";
import { random } from "../src/game/random.ts";
import { playRound } from "../src/game/round.ts";
import { createRules } from "../src/game/rules.ts";
import { HAND, HEAT, WAVES } from "../src/game/tuning.ts";

const PICTURES: Record<string, Spot> = { phone: { x: 2.3, y: 5 }, square: { x: 5, y: 5 }, computer: { x: 8.9, y: 5 } };

function wavesOf(half: Spot, seeds: number): { wave: Wave; pace: number }[] {
  const out: { wave: Wave; pace: number }[] = [];
  for (let seed = 0; seed < seeds; seed++) {
    const director = createDirector(seed, fieldOf(half));
    for (let i = 0; i < 60; i++) {
      const pace = Math.min(HEAT.fastest, 0.84 + 0.01 * i);
      out.push({ wave: director.wave(i, i / 45, pace), pace });
      if (i % 10 === 0) out.push({ wave: director.feast(i, i / 45), pace });
    }
  }
  return out;
}

const tossOf = (path: Path, id: number, field: Field, delay: number): Toss => ({
  id, mould: "ring", flavour: "lime", liquid: null, size: (path.radius * field.metres) / 1.15, spin: 0, hazard: path.kind === "burr", delay,
  from: { x: path.from.x * field.metres, y: path.from.y * field.metres }, peak: { x: path.peak.x * field.metres, y: path.peak.y * field.metres },
});

describe.each(Object.entries(PICTURES))("waves on a %s", (_, half) => {
  const field = fieldOf(half), waves = wavesOf(half, 12);

  it("stay in the picture and within what the arena can do", () => {
    for (const { wave } of waves) {
      expect(wave.slots.length).toBeLessThanOrEqual(WAVES.mostWhole);
      for (const { peak, from, radius } of wave.slots.map((slot) => pathOf(field, slot))) {
        for (const x of [peak.x, from.x, 2 * peak.x - from.x]) expect(Math.abs(x)).toBeLessThanOrEqual(half.x / half.y - radius + 1e-9);
        expect(peak.y).toBeLessThan(1);
      }
    }
  });

  it("can all be had by one hand that knows what comes, without touching a burr", () => {
    for (const { wave, pace } of waves) {
      const paths = wave.slots.map((slot) => pathOf(field, slot)), begin = Math.min(...paths.map(({ enter }) => enter));
      const turns = schedule(paths, pace);
      expect(turns, wave.name).not.toBeNull();
      const arena = createFlatArena(half), heard: GameEvent[] = [], dt = 1 / 120;
      paths.forEach((path, i) => arena.do({ kind: "toss", toss: tossOf(path, i, field, path.enter - begin) }));
      const waiting = turns!.map(({ path, time }) => ({ id: paths.indexOf(path), at: time - begin + 0.4 * HAND.stroke }));
      for (let t = 0; t < 6; t += dt) {
        heard.push(...arena.step(dt));
        const turn = waiting[0], disc = arena.discs.find(({ toss, share }) => toss.id === turn?.id && share === 1);
        if (!turn || t < turn.at) continue;
        waiting.shift();
        if (!disc) continue;
        // Through the middle, along the side of the nearest burr.
        const burr = arena.discs.filter(({ toss }) => toss.hazard).sort((a, b) => Math.hypot(a.x - disc.x, a.y - disc.y) - Math.hypot(b.x - disc.x, b.y - disc.y))[0];
        const away = burr ? Math.atan2(burr.y - disc.y, burr.x - disc.x) + Math.PI / 2 : 0, reach = 1.2 * disc.r;
        const dx = reach * Math.cos(away), dy = reach * Math.sin(away);
        arena.stroke("start", { x: disc.x - dx, y: disc.y - dy });
        arena.stroke("end", { x: disc.x + dx, y: disc.y + dy });
      }
      const cut = new Set(heard.flatMap((event) => (event.kind === "cut" ? event.id : [])));
      paths.forEach(({ kind }, i) => expect(cut.has(i), `${wave.name}: ${kind}`).toBe(kind !== "burr"));
    }
  });
});

it("is the same round of a day for a beginner and for a good player", () => {
  const play = (skill: SkillId) => playRound(createPlayer(SKILLS[skill], random(1)), 20261223, PICTURES.phone!, "daily");
  // What the star brings and the sky holds depends on when one is weightless. All else comes in the same order.
  const director = createDirector(20261223, fieldOf(PICTURES.phone!));
  const order = Array.from({ length: 200 }, (_, i) => {
    const progress = HEAT.daily * i;
    return director.wave(i, Math.min(1, progress / HEAT.waves), Math.min(HEAT.fastest, HEAT.pace[0] + ((HEAT.pace[1] - HEAT.pace[0]) * progress) / HEAT.waves)).name;
  });
  for (const skill of ["beginner", "good"] as const) {
    let next = 0;
    const { waves, rushes } = play(skill), flown = waves.filter((name) => name !== "sky");
    for (const name of flown) if (order[next] === name) next++;
    // A star can be missed, or the round ends before it is cut.
    expect(flown.length - next).toBeLessThanOrEqual(rushes + 3);
    expect(next).toBeGreaterThan(8);
  }
});

it("gives each set of waves two patterns that come back and a few looks of its own", () => {
  const faces = new Set<string>();
  for (let seed = 0; seed < 6; seed++) {
    const director = createDirector(seed, fieldOf(PICTURES.phone!)), length = HEAT.swell.length;
    let before: readonly string[] = [];
    for (let set = 0; set < 8; set++) {
      const waves = Array.from({ length }, (_, i) => director.wave(set * length + i, 0.2 + 0.1 * set, 1)), { face } = waves[0]!;
      expect(waves.every((wave) => wave.face === face)).toBe(true);
      expect(face!.flavours.length).toBeLessThanOrEqual(3);
      const count = (name: string) => waves.filter((wave) => wave.name === name).length;
      const often = [...new Set(waves.map(({ name }) => name as string))].filter((name) => count(name) > 1);
      // A surprise may be in the place of one, and now and then a pattern does not fit.
      expect(often.length).toBeGreaterThan(0);
      expect(often.filter((name) => before.includes(name))).toEqual([]);
      before = often;
      faces.add(JSON.stringify([often, face]));
    }
  }
  expect(faces.size).toBe(48);
  // At the very start there is hardly anything to choose from.
  expect(createDirector(1, fieldOf(PICTURES.phone!)).wave(0, 0, 1).face).toBeNull();
});

it("brings exactly one surprise in so many waves", () => {
  const director = createDirector(4, fieldOf(PICTURES.phone!));
  const names: readonly string[] = Array.from({ length: 6 * WAVES.surprise }, (_, i) => director.wave(i, 0.5, 1).name);
  for (let block = 0; block < 6; block++) {
    expect(names.slice(block * WAVES.surprise, (block + 1) * WAVES.surprise).filter((name) => ["gold", "sweethearts", "parade"].includes(name))).toHaveLength(1);
  }
});

it("keeps what shines for gifts: only stars have all colours", () => {
  for (const [kind, { flavours, moulds }] of Object.entries(CAST)) {
    if (kind !== "star") expect([...flavours, ...moulds]).not.toEqual(expect.arrayContaining(["rainbow"]));
    if (kind !== "star") expect(moulds).not.toContain("star");
  }
});

describe("players made of code", () => {
  const median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]!;
  const play = (skill: SkillId, count = 30) => Array.from({ length: count }, (_, seed) => playRound(createPlayer(SKILLS[skill], random(seed, 7)), seed, PICTURES.phone!));

  it("last as long as they should, and are ranked by skill", () => {
    const [beginner, average, good] = (["beginner", "average", "good"] as const).map((skill) => play(skill));
    const seconds = [beginner!, average!, good!].map((reports) => median(reports.map((report) => report.seconds)));
    const scores = [beginner!, average!, good!].map((reports) => median(reports.map((report) => report.score)));
    expect(seconds[0]).toBeGreaterThan(35);
    expect(seconds[0]).toBeLessThan(80);
    expect(seconds[2]).toBeGreaterThan(150);
    expect(seconds[2]).toBeLessThan(300);
    expect(scores[1]).toBeGreaterThan(2 * scores[0]!);
    expect(scores[2]).toBeGreaterThan(2 * scores[1]!);
  });

  it("lose nearly nothing when they make no mistakes, also after five minutes", () => {
    const reports = Array.from({ length: 12 }, (_, seed) => playRound(createPlayer(SKILLS.perfect, random(seed)), seed, PICTURES.phone!, "main", 300));
    expect(reports.every(({ over }) => !over)).toBe(true);
    expect(reports.flatMap(({ losses }) => losses).length).toBeLessThanOrEqual(3);
  });

  it("get nowhere by scribbling", () => {
    const scribbled = Array.from({ length: 100 }, (_, seed) => playRound(createScribbler(), seed, PICTURES.phone!).score);
    expect(median(scribbled)).toBeLessThan(0.7 * median(play("beginner", 100).map(({ score }) => score)));
  });
});

it("never asks for more than six whole ones at once", () => {
  const rules = createRules(), arena = createFlatArena(PICTURES.computer!);
  rules.start("main", 11, PICTURES.computer!);
  const player = createPlayer(SKILLS.average, random(2));
  let heard: readonly GameEvent[] = [], most = 0;
  for (let i = 0; i < 60 * 120; i++) {
    for (const command of rules.step(1 / 60, heard).commands) arena.do(command);
    player.play(arena, 1 / 60);
    heard = arena.step(1 / 60);
    most = Math.max(most, arena.discs.filter(({ share }) => share === 1).length);
  }
  expect(most).toBeLessThanOrEqual(WAVES.mostWhole);
});
