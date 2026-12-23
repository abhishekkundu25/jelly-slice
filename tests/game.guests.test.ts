import { expect, test } from "vitest";
import { CORES } from "../src/geometry/index.ts";
import { MOULD_FIELDS } from "../src/geometry/fields.ts";
import { createMould } from "../src/geometry/index.ts";
import { CAST, dress, GUESTS, holds, type Kind } from "../src/game/cast.ts";
import { createDirector } from "../src/game/director.ts";
import { fieldOf } from "../src/game/field.ts";
import { random } from "../src/game/random.ts";
import { HEAT } from "../src/game/tuning.ts";
import type { MouldId } from "../src/core/types.ts";
import { FLAVOURS } from "../src/render/flavours.ts";
import { grainOf, laidOut } from "../src/render/media.ts";

const PHONE = fieldOf({ x: 4.05, y: 8.77 });

/** Everything that somebody meets in so many waves of a round, as mould and flavour. */
function met(round: number, seed: number, waves = 24) {
  const director = createDirector(seed, PHONE, round), dice = random(seed), seen: { kind: Kind; mould: MouldId; flavour: string; filled: boolean }[] = [];
  for (let i = 0; i < waves; i++) {
    const { slots, face } = director.wave(i, i / HEAT.waves, 0.9);
    for (const { kind, filled = false } of slots) seen.push({ kind, filled, ...dress(kind, dice, face, filled) });
  }
  return seen;
}
const isThere = (seen: ReturnType<typeof met>, { mould, colour }: (typeof GUESTS)[number]) => seen.some((one) => (mould ? one.mould === mould : one.flavour === colour));

test("somebody new comes now and then for thirty rounds, and nobody before their time", () => {
  expect(GUESTS.map(({ round }) => round)).toEqual([...GUESTS.map(({ round }) => round)].sort((a, b) => a - b));
  for (const round of [10, 30]) expect(GUESTS.some((guest) => guest.round === round)).toBe(true);
  for (let round = 1; round <= 32; round++) {
    const late = GUESTS.filter((guest) => guest.round > round);
    for (let seed = 0; seed < 5; seed++) for (const guest of late) expect(isThere(met(round, seed), guest)).toBe(false);
  }
});

test("each is met in its first round by who gets past the first dozen of waves", () => {
  for (const guest of GUESTS) {
    const rounds = Array.from({ length: 20 }, (_, seed) => isThere(met(guest.round, seed, 18), guest));
    expect(rounds.filter(Boolean).length, guest.mould ?? guest.colour).toBeGreaterThanOrEqual(15);
  }
});

test("old and new are mixed, and no round shows all of them", () => {
  const share = Array.from({ length: 30 }, (_, seed) => met(99, seed)).map((seen) => ({
    guests: GUESTS.filter((guest) => isThere(seen, guest)).length,
    old: seen.filter(({ kind, mould, flavour }) => CAST[kind].moulds.includes(mould) && CAST[kind].flavours.includes(flavour)).length / seen.length,
  }));
  expect(Math.max(...share.map(({ guests }) => guests))).toBeLessThan(9);
  const old = share.reduce((sum, one) => sum + one.old, 0) / share.length;
  expect(old).toBeGreaterThan(0.5);
  expect(old).toBeLessThan(0.85);
});

test("liquid is only in what can hold it", () => {
  for (const mould of Object.keys(CORES) as MouldId[]) if (CORES[mould].length === 0 && mould !== "burr") expect(holds(mould, "lime")).toBe(false);
  for (const { id, pattern } of FLAVOURS) if (pattern?.lay && GUESTS.some(({ colour }) => colour === id)) expect(holds("cube", id), id).toBe(false);
  for (let seed = 0; seed < 40; seed++) for (const { kind, filled, mould, flavour } of met(99, seed)) if (filled && kind !== "burr") expect(holds(mould, flavour), `${mould} ${flavour}`).toBe(true);
});

test("every colour lies in each mould without a hole, and near where the jelly is", () => {
  for (const { id, pattern } of FLAVOURS) {
    if (!pattern?.lay) continue;
    for (const mould of Object.keys(MOULD_FIELDS) as MouldId[]) {
      const { surface } = createMould(mould, 0.24, 0.06), kind = new Uint8Array(surface.kind.length).fill(1), places = laidOut({ rest: surface.rest, kind }, pattern, mould, grainOf(pattern, mould));
      expect(places.every(Number.isFinite), `${id} ${mould}`).toBe(true);
      expect(Math.max(...places.map(Math.abs))).toBeLessThan(2);
    }
  }
});
