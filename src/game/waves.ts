/**
 * Waves, written as patterns. Each has a moment in which one stroke, straight or bent, goes through all of it. To know
 * that moment is what one learns.
 */
import type { Field, Slot } from "./field.ts";
import type { Random } from "./random.ts";

interface Sheet {
  readonly field: Field;
  readonly dice: Random;
  /** How many the heat asks for. Patterns take what they can use. */
  readonly count: number;
  readonly heat: number;
}

export interface Pattern {
  /** Heat in which it comes. */
  readonly heat: readonly [number, number];
  /** How often, compared with the others. */
  readonly weight: number;
  readonly count: readonly [number, number];
  /** Has its own burrs, and gets no others. */
  readonly burrs?: true;
  slots(sheet: Sheet): Slot[];
}

const spread = (i: number, n: number) => (n < 2 ? 0 : (2 * i) / (n - 1) - 1);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Every other one lower, where the picture is too narrow for all of them side by side. */
const drop = (i: number, n: number, { across }: Field) => (n > across && i % 2 ? 0.45 : 0);

export const PATTERNS = {
  /** One, in the middle, high. */
  solo: { heat: [0, 0.22], weight: 2, count: [1, 1], slots: ({ dice }) => [{ kind: "plain", u: dice.between(-0.4, 0.4), v: 0.5, from: dice.between(-0.3, 0.3), moment: 0 }] },
  /** Two at the same height. The first line that anybody cuts. */
  pair: {
    heat: [0, 0.35], weight: 3, count: [2, 2],
    slots: ({ dice }) => {
      const v = dice.between(0.25, 0.55), u = dice.between(0.4, 0.6);
      return [-1, 1].map((side) => ({ kind: "plain", u: side * u, v, from: side * dice.between(0.1, 0.7), moment: 0 }));
    },
  },
  /** An arch, all at once. */
  fan: {
    heat: [0.2, 2], weight: 3, count: [3, 5],
    slots: ({ field, count: n }) => {
      return range(n).map((i) => {
        const u = spread(i, n) * 0.9;
        return { kind: "plain", u, v: 0.62 - 0.3 * u * u - drop(i, n, field), from: 0.3 * u, moment: 0 };
      });
    },
  },
  /** One after the other across the picture, each higher. */
  ladder: {
    heat: [0.15, 2], weight: 3, count: [3, 5],
    slots: ({ dice, count: n, heat }) => {
      const way = dice.sign(), beat = 0.3 - 0.1 * Math.min(1, heat);
      return range(n).map((i) => ({ kind: "plain", u: way * spread(i, n) * 0.85, v: 0.05 + (0.6 * i) / (n - 1), from: way * spread(i, n) * 0.7, moment: i * beat }));
    },
  },
  /** Straight up, one above the other: a stroke downwards. */
  column: {
    heat: [0.05, 2], weight: 2, count: [2, 4],
    slots: ({ dice, count: n }) => {
      const u = dice.between(-0.6, 0.6);
      return range(n).map((i) => ({ kind: "plain", u, v: 0.75 - (1.15 * i) / Math.max(2, n - 1), from: u + 0.25 * dice.sign(), moment: 0 }));
    },
  },
  /** Two groups from both sides that meet in the middle for a moment. */
  cross: {
    heat: [0.2, 2], weight: 3, count: [2, 4],
    slots: ({ field, count: n }) =>
      range(n).map((i) => {
        const side = i % 2 ? 1 : -1, row = i >> 1;
        // They pass each other above and below, or side by side they would bump.
        return { kind: "plain", u: side * 0.08, v: 0.65 - 0.62 * row - (i % 2) * Math.max(0.3, 2.1 * field.radius), from: side * 0.95, moment: 0 };
      }),
  },
  /** Left, right, left: no line, only rhythm. */
  seesaw: {
    heat: [0.08, 2], weight: 2, count: [2, 5],
    slots: ({ dice, count: n, heat }) => {
      const way = dice.sign(), beat = 0.5 - 0.14 * Math.min(1, heat);
      return range(n).map((i) => ({ kind: "plain", u: way * (i % 2 ? 0.65 : -0.65), v: dice.between(0.2, 0.6), from: way * (i % 2 ? 0.8 : -0.8), moment: i * beat }));
    },
  },
  /** Out of one place, to all sides. */
  fountain: {
    heat: [0.38, 2], weight: 2, count: [4, 6],
    slots: ({ dice, count: n }) => {
      const order = dice.shuffle(range(n));
      return order.map((place, i) => ({ kind: "plain", u: spread(place, n) * 0.9, v: 0.35 + 0.35 * dice.next(), from: 0, moment: i * 0.2 }));
    },
  },
  /** Many small ones, hardly two at a time. */
  rain: {
    heat: [0.45, 2], weight: 2, count: [5, 6],
    slots: ({ dice, count: n, heat }) => {
      let u = dice.between(-0.9, 0.9);
      return range(n).map((i) => {
        u += dice.between(0.6, 1.2);
        if (u > 0.95) u -= 1.9;
        return { kind: "small", u, v: dice.between(0.1, 0.7), from: 0.8 * u, moment: i * (0.34 - 0.08 * Math.min(1, heat)) };
      });
    },
  },
  /** One that fills half the picture and stays. */
  giant: { heat: [0.02, 2], weight: 1, count: [1, 1], slots: ({ dice }) => [{ kind: "giant", u: dice.between(-0.2, 0.2), v: 0.6, from: dice.between(-0.2, 0.2), moment: 0 }] },
  /** A bear, and somebody who comes with it. */
  picnic: {
    heat: [0.06, 2], weight: 2, count: [2, 3],
    slots: ({ dice, count: n }) => {
      const side = dice.sign();
      return [
        { kind: "bear", u: -0.45 * side, v: 0.3, from: -0.5 * side, moment: 0 },
        ...range(n - 1).map((i): Slot => ({ kind: "plain", u: side * 0.55, v: 0.6 - 0.65 * i, from: side * 0.4, moment: 0.15 })),
      ];
    },
  },
  /** Low and quick, in a row. */
  hop: {
    heat: [0.32, 2], weight: 2, count: [3, 4],
    slots: ({ dice, count: n }) => {
      const way = dice.sign();
      return range(n).map((i) => ({ kind: "bunny", u: way * spread(i, n) * 0.85, v: 0.12, from: way * (spread(i, n) - 0.35) * 0.85, moment: i * 0.3 }));
    },
  },
  /** From one side to the other, one behind the other. */
  flight: {
    heat: [0.25, 2], weight: 2, count: [2, 4],
    slots: ({ dice, count: n }) => {
      const way = dice.sign();
      return range(n).map((i) => ({ kind: "duck", u: 0, v: 0.55 - 0.1 * (i % 2), from: -way * 0.98, moment: i * 0.36 }));
    },
  },
  /** Moon jellies rise straight up, one beside the other, each a little later. Only when they have come. */
  bloom: {
    heat: [0.05, 2], weight: 0, count: [3, 4],
    slots: ({ field, dice, count: n }) => {
      const way = dice.sign();
      return range(n).map((i) => ({ kind: "medusa", u: way * spread(i, n) * 0.8, v: 0.62 - drop(i, n, field), from: way * spread(i, n) * 0.8, moment: i * 0.24 }));
    },
  },
  /** One octopus among others. */
  whirl: {
    heat: [0.5, 2], weight: 2, count: [2, 4],
    slots: ({ dice, count: n }) => {
      const side = dice.sign();
      return range(n).map((i) => ({ kind: i ? "plain" : "octopus", u: side * (i ? -spread(i - 1, n - 1) * 0.75 : 0), v: i ? 0.2 : 0.75, from: side * (i ? 0.3 : 0), moment: i ? 0.2 : 0 }));
    },
  },
  /** A burr between two. The straight line is closed, a bow over it is not. */
  gate: {
    heat: [0.18, 2], weight: 2, count: [2, 2], burrs: true,
    slots: ({ dice }) => {
      const v = dice.between(0.2, 0.45);
      return [
        { kind: "plain", u: -0.85, v, from: -0.6, moment: 0 },
        { kind: "burr", u: 0, v: v - 0.15, from: 0, moment: 0 },
        { kind: "plain", u: 0.85, v, from: 0.6, moment: 0 },
      ];
    },
  },
  /** A burr in the middle of a ring, with four around it. */
  flower: {
    heat: [0.55, 2], weight: 2, count: [4, 4], burrs: true,
    slots: ({ field }) => {
      const reach = Math.min(0.62, field.wide - 1.1 * field.radius);
      const u = reach / (field.wide - field.radius);
      return [
        { kind: "burr", u: 0, v: 0.12, from: 0, moment: 0 },
        ...[[-u, 0.12], [0, 0.74], [u, 0.12], [0, -0.5]].map(([x, v]): Slot => ({ kind: "plain", u: x!, v: v!, from: 0.8 * x!, moment: 0 })),
      ];
    },
  },
} satisfies Record<string, Pattern>;

export type PatternId = keyof typeof PATTERNS;

/** Comes once in many waves. */
export const SURPRISES = {
  /** A golden duck, fast. */
  gold: ({ dice }: Sheet): Slot[] => {
    const way = dice.sign();
    return [
      { kind: "gold", u: 0, v: 0.72, from: -way * 0.98, moment: 0.5 },
      { kind: "plain", u: way * 0.4, v: 0.1, from: way * 0.4, moment: 0 },
    ];
  },
  /** Two hearts that meet. In one stroke they give a heart back. */
  sweethearts: ({ field }: Sheet): Slot[] =>
    [-1, 1].map((side) => ({ kind: "heart", u: side * Math.min(0.5, (1.6 * field.radius) / (field.wide - field.radius)), v: 0.5, from: side, moment: 0 })),
  /** Everybody, on one line. */
  parade: ({ dice }: Sheet): Slot[] => {
    const way = dice.sign();
    return (["bunny", "duck", "bear", "octopus", "bunny"] as const).map((kind, i) => ({ kind, u: way * spread(i, 5) * 0.9, v: 0.15 + 0.12 * i, from: way * spread(i, 5) * 0.8, moment: 0.22 * i }));
  },
} satisfies Record<string, (sheet: Sheet) => Slot[]>;

export type SurpriseId = keyof typeof SURPRISES;
