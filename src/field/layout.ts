import type { MouldId } from "../core/types.ts";
import { PLAIN } from "../render/flavours.ts";

export const MOULDS: readonly MouldId[] = ["pudding", "ring", "heart", "star", "bear"];
export const MOST_JELLIES = 2048;
/**
 * Distance between neighbours in a row. The widest jelly measures 2.2 across, so there is room for it to spread as
 * it lands and to slide as far as its edge lets it.
 */
const SPACING = 3.1;
const ROW = SPACING * Math.sqrt(0.75);
const JITTER = 0.14;
/** Radius around its home in which a jelly is kept. */
export const EDGE = 1.3;

/** Where a jelly stands on the big table. Its own simulation knows nothing of this. */
export interface Home {
  readonly x: number;
  readonly z: number;
  /** Turn about the vertical, in radians. */
  readonly yaw: number;
  /** Place in `MOULDS`, and the number of the jelly among those of its mould. */
  readonly mould: number;
  readonly slot: number;
  /** Place in `PLAIN`. */
  readonly flavour: number;
}

/** The part of the table that the camera sees: its place, and half the width of the view one unit away. */
export interface Outlook {
  readonly z: number;
  readonly nearest: number;
  readonly halfWidth: number;
}

/** Homes in the view of the camera, the nearest first. The camera looks along -z. */
export function layOut({ z, nearest, halfWidth }: Outlook): Home[] {
  const next = randomNumbers(7);
  const spots: { x: number; z: number; far: number }[] = [];
  // Rows are added until they hold enough even after sorting by distance.
  for (let row = 0; spots.length < 1.3 * MOST_JELLIES; row++) {
    const depth = nearest + row * ROW;
    const reach = halfWidth * depth + 0.5 * SPACING;
    const shift = row % 2 ? 0.5 : 0;
    for (let column = -Math.ceil(reach / SPACING); column * SPACING <= reach; column++) {
      const x = (column + shift) * SPACING;
      if (Math.abs(x) <= reach) spots.push({ x: x + JITTER * (2 * next() - 1), z: z - depth + JITTER * (2 * next() - 1), far: Math.hypot(x, depth) });
    }
  }
  spots.sort((a, b) => a.far - b.far);
  const used = MOULDS.map(() => 0);
  let last = 0;
  return spots.slice(0, MOST_JELLIES).map(({ x, z }) => {
    const mould = Math.floor(next() * MOULDS.length);
    // Never the flavour of the one before, which often stands next to it.
    last = (last + 1 + Math.floor(next() * (PLAIN.length - 1))) % PLAIN.length;
    return { x, z, yaw: 0.9 * (2 * next() - 1), mould, slot: used[mould]++, flavour: last };
  });
}

/** The same numbers in every run. */
export function randomNumbers(seed: number): () => number {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
