/**
 * Writes what comes next. A wave depends on the seed, its number and the heat, and on nothing that the player did
 * otherwise, so that everybody who plays the round of a day with the same seed gets the same waves.
 */
import { FILLABLE, faceOf, type Face } from "./cast.ts";
import type { Spot } from "./contract.ts";
import { fair } from "./fair.ts";
import { pathOf, radiusOf, type Field, type Slot } from "./field.ts";
import { random, type Random } from "./random.ts";
import { BURRS, HEAT, SETS, STAR, WAVES } from "./tuning.ts";
import { PATTERNS, SURPRISES, type Pattern, type PatternId, type SurpriseId } from "./waves.ts";

export interface Wave {
  readonly name: PatternId | SurpriseId | "sky" | "lesson";
  readonly slots: readonly Slot[];
  /** That of the set it is in. */
  readonly face?: Face | null;
}

/** Own streams of random numbers for things that must not disturb each other. */
const Stream = { Wave: 1, Place: 2, Bag: 3, Feast: 4, Sky: 5, Set: 6 } as const;

export const mix = ([cold, hot]: readonly [number, number], heat: number): number => cold + (hot - cold) * Math.max(0, Math.min(1, heat));

/** Heat after so much progress. */
export const heatAt = (progress: number): number => Math.min(1, progress / HEAT.waves);

/** How fast the world runs then. */
export const paceAt = (progress: number): number => Math.min(HEAT.fastest, HEAT.pace[0] + ((HEAT.pace[1] - HEAT.pace[0]) * progress) / HEAT.waves);

export interface Director {
  /** Wave number `index`, with the heat of the round. The swell of its set is added here. */
  wave(index: number, heat: number, pace: number): Wave;
  /** The one that brings the star: many at once, so that there is something to catch. */
  feast(index: number, heat: number): Wave;
  /** So many that hang in the sky as a figure, with what hangs there already. */
  sky(index: number, page: number, taken: readonly Spot[], many: number): Wave;
}

/** `round` is how many rounds somebody has begun, which tells who may come. In the round of the day it is not asked. */
export function createDirector(seed: number, field: Field, round = Infinity): Director {
  const recent: PatternId[] = [];
  /** The set of waves that is on: its number, what it looks like, and the two patterns that come back in it. */
  let set: { readonly number: number; readonly face: Face | null; readonly patterns: readonly PatternId[] } = { number: -1, face: null, patterns: [] };

  /** Whether there was a set with a face yet. */
  let isFirst = true;

  const isOpen = (id: PatternId, heat: number) => heat >= PATTERNS[id].heat[0] && heat <= PATTERNS[id].heat[1];

  const choose = (dice: Random, heat: number, only?: readonly PatternId[]): PatternId => {
    const open = (Object.keys(PATTERNS) as PatternId[]).filter((id) => (only ? only.includes(id) : isOpen(id, heat)) && !recent.includes(id));
    let left = dice.next() * open.reduce((sum, id) => sum + PATTERNS[id].weight, 0);
    return open.find((id) => (left -= PATTERNS[id].weight) < 0) ?? "solo";
  };

  const write = (id: PatternId, dice: Random, heat: number): Slot[] => {
    const pattern: Pattern = PATTERNS[id];
    const count = Math.round(mix(pattern.count, heat + dice.between(-0.25, 0.15)));
    return pattern.slots({ field, dice, count, heat });
  };

  const fill = (slots: Slot[], many: number, dice: Random): Slot[] => {
    const chosen = new Set(dice.shuffle(slots.filter(({ kind }) => FILLABLE.includes(kind))).slice(0, many));
    return slots.map((slot) => (chosen.has(slot) ? { ...slot, filled: true } : slot));
  };

  /** Puts a burr where it is in the way, but never so that something cannot be had. */
  const addBurr = (slots: Slot[], dice: Random, pace: number): Slot[] => {
    if (slots.length >= WAVES.mostWhole) return slots;
    const moments = slots.map(({ moment }) => moment);
    for (let i = 0; i < 10; i++) {
      const u = dice.between(-0.9, 0.9);
      const burr: Slot = { kind: "burr", u, v: dice.between(-0.05, 0.6), from: u + dice.between(-0.6, 0.6), moment: dice.between(Math.min(...moments), Math.max(...moments) + 0.1) };
      if (fair([...slots, burr].map((slot) => pathOf(field, slot)), pace)) return [...slots, burr];
    }
    return slots;
  };

  const surpriseAt = (index: number): SurpriseId | null => {
    const block = Math.floor(index / WAVES.surprise);
    const place = Math.floor(random(seed, Stream.Place, block).between(5, WAVES.surprise));
    if (index % WAVES.surprise !== place) return null;
    const names = Object.keys(SURPRISES) as SurpriseId[];
    // Out of a bag, so that nobody waits for one that never comes.
    return random(seed, Stream.Bag, Math.floor(block / names.length)).shuffle(names)[block % names.length]!;
  };

  /** Two patterns that take turns, and few looks, or every round would be a bit of everything. */
  const setAt = (number: number, heat: number): typeof set => {
    const dice = random(seed, Stream.Set, number), open = (Object.keys(PATTERNS) as PatternId[]).filter((id) => id !== "solo" && PATTERNS[id].weight > 0 && isOpen(id, heat));
    // At the very start there are too few to leave any out.
    if (open.length < SETS.least) return { number, face: null, patterns: [] };
    const first = choose(dice, heat, open.filter((id) => !set.patterns.includes(id))), second = choose(dice, heat, open.filter((id) => id !== first && !set.patterns.includes(id)));
    const face = faceOf(dice, round, isFirst), own = face.guests.find(({ pattern }) => pattern && isOpen(pattern, heat) && !set.patterns.includes(pattern))?.pattern;
    isFirst = false;
    return { number, face, patterns: own ? [own, first === own ? second : first] : [first, second] };
  };

  const remember = (id: PatternId) => {
    recent.push(id);
    if (recent.length > 2) recent.shift();
  };

  return {
    wave(index, base, pace) {
      const dice = random(seed, Stream.Wave, index);
      const beat = index % HEAT.swell.length, heat = Math.max(0, base + HEAT.swell[beat]!);
      const number = Math.floor(index / HEAT.swell.length);
      if (number !== set.number) set = setAt(number, base);
      const { face } = set, own = set.patterns[SETS.order[beat]!];
      const surprise = surpriseAt(index);
      if (surprise) return { name: surprise, slots: SURPRISES[surprise]({ field, dice, count: 5, heat }), face };
      for (let i = 0; i < 12; i++) {
        // One that cannot be written fairly here leaves its place to others.
        const id = own && i < 4 ? own : choose(dice, heat), burrs = (PATTERNS[id] as Pattern).burrs;
        let slots = fill(write(id, dice, heat), HEAT.filled[beat]!, dice);
        if (!fair(slots.map((slot) => pathOf(field, slot)), pace)) continue;
        if (!burrs && heat > BURRS.from && dice.chance(mix(BURRS.chance, heat))) {
          slots = addBurr(slots, dice, pace);
          if (heat > BURRS.second && dice.chance(0.5)) slots = addBurr(slots, dice, pace);
        }
        remember(id);
        return { name: id, slots, face };
      }
      return { name: "solo", slots: write("solo", dice, heat), face };
    },

    feast(index, heat) {
      const dice = random(seed, Stream.Feast, index);
      const id = choose(dice, heat, ["fan", "ladder", "fountain", "seesaw"]);
      const slots = write(id, dice, Math.max(0.5, heat)).slice(0, WAVES.mostWhole - 1);
      const star: Slot = { kind: "star", u: dice.between(-0.3, 0.3), v: STAR.height, from: 0, moment: 0 };
      const rise = (slot: Slot) => pathOf(field, slot).rise;
      return { name: id, face: set.face, slots: [{ ...star, moment: rise(star) }, ...slots.map((slot, i) => ({ ...slot, moment: STAR.ahead + i * STAR.beat + rise(slot) }))] };
    },

    sky(index, page, taken, many) {
      const dice = random(seed, Stream.Sky, index, page);
      const count = many - taken.length;
      const turn = dice.between(0, Math.PI), bend = dice.pick([0, 0.35, -0.35]), wave = dice.chance(0.4) ? 0.3 : 0;
      const free = taken.map((spot) => ({ spot, reach: 2.2 * field.radius }));
      const slots: Slot[] = [];
      const put = (kind: "plain" | "burr", x: number, y: number, gap: number) => {
        const room = field.wide - radiusOf(field, kind), high = 0.95 - field.radius;
        x = Math.max(-room, Math.min(room, x));
        y = Math.max(-high, Math.min(high, y));
        if (free.some(({ spot, reach }) => Math.hypot(spot.x - x, spot.y - y) < reach)) return;
        free.push({ spot: { x, y }, reach: gap });
        slots.push({ kind, u: x / room, v: y, from: (0.6 * x) / room, moment: 0.12 * slots.length, filled: kind === "plain" && slots.length === 0 });
      };
      // A line, a bow or a wave across the picture: once it hangs there, one can see the stroke.
      const wide = Math.min(0.95 * field.wide, 1.1), high = 0.7, n = Math.max(count, 0);
      for (let i = 0; i < n; i++) {
        const s = n < 2 ? 0 : (2 * i) / (n - 1) - 1, off = bend * (1 - 2 * s * s) + wave * (i % 2 ? 1 : -1);
        put("plain", wide * (s * Math.cos(turn) - off * Math.sin(turn)), high * (s * Math.sin(turn) + off * Math.cos(turn)), 2.2 * field.radius);
      }
      // From the second time on a burr hangs there too, beside the line.
      if (index > 0 && page < 2 && taken.length + slots.length < WAVES.mostWhole) {
        const side = dice.sign() * dice.between(0.4, 0.6);
        put("burr", -side * Math.sin(turn), side * Math.cos(turn), 2.2 * field.radius);
      }
      return { name: "sky", slots, face: set.face };
    },
  };
}
