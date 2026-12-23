/** The picture, and how things fly through it. Lengths are in heights: half the height of the picture is 1. */
import { CAST, type Kind } from "./cast.ts";
import type { Spot } from "./contract.ts";
import { GRAVITY, SIZE } from "./tuning.ts";

export interface Field {
  /** Metres in a height. */
  readonly metres: number;
  /** Half the width that is played in. */
  readonly wide: number;
  /** Radius of an ordinary jelly. */
  readonly radius: number;
  /** How many of them fit side by side with room to tell them apart. */
  readonly across: number;
}

export function fieldOf(half: Spot): Field {
  const wide = Math.min(half.x / half.y, SIZE.widest);
  const radius = SIZE.radius * Math.min(1, Math.sqrt(half.x / half.y));
  return { metres: half.y, wide, radius, across: Math.max(2, Math.floor((2 * wide) / (2.3 * radius))) };
}

export const radiusOf = (field: Field, kind: Kind): number => field.radius * CAST[kind].size;

/** A jelly of a wave, as patterns write it. */
export interface Slot {
  readonly kind: Kind;
  /** Where the top of its way is: from -1, the left end of the picture, to 1, and in heights. */
  readonly u: number;
  readonly v: number;
  /** Where it enters, like `u`. */
  readonly from: number;
  /** When it is at the top. Those with the same moment keep their places to each other, up and down. */
  readonly moment: number;
  readonly filled?: boolean;
}

/** The way of one jelly. */
export interface Path {
  readonly kind: Kind;
  readonly radius: number;
  readonly peak: Spot;
  readonly from: Spot;
  /** When it enters, and seconds from there to the top. */
  readonly enter: number;
  readonly rise: number;
}

export function pathOf(field: Field, { kind, u, v, from, moment }: Slot): Path {
  const radius = radiusOf(field, kind);
  const room = Math.max(0, field.wide - radius);
  const x = Math.max(-1, Math.min(1, u)) * room;
  // It has to come down inside the picture too.
  const start = Math.max(-room, 2 * x - room, Math.min(room, 2 * x + room, from * room));
  const y = Math.min(v, 1 - 0.8 * radius), low = -1 - 1.2 * radius;
  const rise = Math.sqrt((2 * (y - low)) / GRAVITY);
  return { kind, radius, peak: { x, y }, from: { x: start, y: low }, enter: moment - rise, rise };
}

export function at(path: Path, time: number): Spot {
  const t = time - path.enter - path.rise;
  return { x: path.peak.x + ((path.peak.x - path.from.x) * t) / path.rise, y: path.peak.y - (GRAVITY * t * t) / 2 };
}

/** When it has left the picture. */
export const leaves = (path: Path): number => path.enter + 2 * path.rise;

/** Shows enough of itself to be cut. */
export const shows = (path: Path, time: number): boolean => time > path.enter && time < leaves(path) && at(path, time).y > -1;
