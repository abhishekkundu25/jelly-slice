/** The first round of somebody new. It explains nothing, it only tosses things in an order in which they explain themselves. */
import type { Slot } from "./field.ts";

interface Lesson {
  readonly slots: readonly Slot[];
  /** Comes again when something of it fell, up to so many times. */
  readonly again: number;
}

const one = (slot: Partial<Slot>): Slot => ({ kind: "plain", u: 0, v: 0.55, from: 0, moment: 0, ...slot });

export const LESSONS: readonly Lesson[] = [
  // One can cut this. It comes until somebody does.
  { slots: [one({ kind: "giant", v: 0.45 })], again: Infinity },
  { slots: [one({ v: 0.6 })], again: 2 },
  // Two side by side, close enough that one stroke goes through both nearly by itself.
  { slots: [one({ u: -0.45, v: 0.4, from: -0.3 }), one({ u: 0.45, v: 0.4, from: 0.3 })], again: 1 },
  // What is in it fills the meter.
  { slots: [one({ filled: true, u: -0.5, from: -0.4 }), one({ filled: true, u: 0.5, from: 0.4, moment: 0.5 })], again: 1 },
  // Alone in the picture and slow: one looks at it before one can touch it by mistake.
  { slots: [one({ kind: "burr", v: 0.35 })], again: 0 },
  { slots: [one({ kind: "burr", u: -0.7, v: 0.35, from: -0.5 }), one({ u: 0.7, from: 0.5 })], again: 1 },
  { slots: [one({ kind: "bear", u: -0.5, v: 0.4, from: -0.4 }), one({ kind: "bear", u: 0.5, v: 0.4, from: 0.4, moment: 0.3 })], again: 0 },
];
