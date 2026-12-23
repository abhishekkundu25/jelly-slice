import * as THREE from "three";
import type { MouldId } from "../core/types";
import type { Portion, Sky } from ".";
import { copyAir, type Air } from "./air";
import { FINEST, type Level } from "./loose";
import type { Opening, Pocket, Pose, Side } from "./pocket";
import type { Chart, PuddleShot } from "./puddle";
import { LEVELS, type Report } from "./thermostat";

/** Pieces, with `NUMBERS` for each: place, turn, back and middle of the pose, the reach, and 1 if it has moved. */
export interface Places {
  readonly ids: readonly number[];
  readonly numbers: Float64Array;
}
export const NUMBERS = 26;

/** A pocket. What never changes of it is sent once, and has a number from then on. */
export interface SentPocket {
  readonly id: number;
  readonly key: number;
  readonly form: Pick<Pocket, "mould" | "size" | "liquid" | "points" | "openings" | "sides"> | null;
  readonly volume: number;
  readonly air: Air;
  readonly takes: boolean;
}

/** From the page to the worker. */
export type Order =
  /** Find out what a particle costs, while there is time. */
  | { readonly kind: "warm"; readonly gravity: number }
  /** Everything as it was in a snapshot, or in the one with this number that the page is still waiting for. */
  | { readonly kind: "load"; readonly shot: { readonly pockets: readonly SentPocket[]; readonly loose: Int16Array; readonly level: Level; readonly puddle: PuddleShot } | number; readonly places: Places }
  | { readonly kind: "pour"; readonly place: Places; readonly mould: MouldId; readonly liquid: string; readonly size: number }
  | { readonly kind: "divide"; readonly id: number; readonly portions: readonly Portion[] }
  | { readonly kind: "burst"; readonly id: number; readonly share: number; readonly force: number }
  | { readonly kind: "remove"; readonly id: number }
  | {
      readonly kind: "step";
      readonly dt: number;
      readonly gravity: number;
      /** All pieces there are. */
      readonly places: Places;
      /** What the worker does not know yet of some of them. */
      readonly fresh: readonly { readonly id: number; readonly mould: MouldId; readonly size: number; readonly sides: readonly Side[] | null }[];
    }
  /** Send a snapshot with this number. */
  | { readonly kind: "save"; readonly ticket: number }
  | { readonly kind: "clear" };

/** All orders of a frame. Each gets an `Answer`. */
export interface Mail {
  readonly number: number;
  readonly orders: readonly Order[];
  /** The surfaces that have changed. `block` has the positions and then the normals of each, so many numbers for either. */
  readonly skins: readonly { readonly id: number; readonly length: number }[];
  readonly block: ArrayBuffer;
  readonly coarse: boolean;
  readonly sky: Sky | null;
  /** Set by hand in the gauge. */
  readonly fixed: Level | null;
  /** Memory that the page is done with. */
  readonly used: readonly ArrayBuffer[];
}

/** The surface of loose liquid. */
export interface Mesh {
  readonly vertices: number;
  readonly indices: number;
  /** Holds one after another: positions, motions (see `Mesher.carry`), indices, and normals. */
  readonly block: ArrayBuffer;
  /** The kind of all vertices, or that of each. */
  readonly kind: number | Float32Array;
  /** The pieces that the motions mean. */
  readonly pieces: readonly number[];
}

/** An open pocket, or one that its particles have just joined. */
export interface PocketNews {
  readonly id: number;
  readonly volume: number;
  readonly within: number;
  readonly takes: boolean;
  readonly full: number;
  /** `share` is at `at` in `Answer.shares`. */
  readonly grid: { readonly cell: number; readonly from: readonly [number, number, number]; readonly size: readonly [number, number, number]; readonly at: number } | null;
}

export interface Saved {
  readonly ticket: number;
  readonly pockets: readonly Omit<SentPocket, "key" | "form">[];
  readonly loose: Int16Array;
  readonly level: Level;
  /** Null if it is that of the snapshot before. */
  readonly puddle: PuddleShot | null;
}

/** From the worker to the page. */
export interface Answer {
  readonly number: number;
  /** Whether anything looks different. If not, there is no mesh and no chart. */
  readonly changed: boolean;
  readonly moves: boolean;
  readonly volume: number;
  readonly pockets: readonly PocketNews[];
  readonly shares: ArrayBuffer | null;
  readonly mesh: Mesh | null;
  /** Undefined if it is still the last one. `block` holds its lists. */
  readonly chart?: { readonly frame: Omit<Chart, "cells" | "tops" | "tiles">; readonly tiles: number; readonly block: ArrayBuffer } | null;
  readonly saved: readonly Saved[];
  readonly gushes: readonly { readonly at: readonly [number, number, number]; readonly strength: number }[];
  readonly report: Report;
  readonly used: ArrayBuffer;
}

/** What the worker sends first. */
export const HELLO = "hello";

export function pack(pieces: readonly { readonly id: number; readonly pose: Pose; readonly reach: number; readonly moved?: boolean }[]): Places {
  const numbers = new Float64Array(NUMBERS * pieces.length);
  pieces.forEach(({ pose: { place, turn, back, middle }, reach, moved = true }, i) => {
    const at = NUMBERS * i;
    place.toArray(numbers, at);
    turn.toArray(numbers, at + 3);
    back.toArray(numbers, at + 12);
    middle.toArray(numbers, at + 21);
    numbers[at + 24] = reach;
    numbers[at + 25] = +moved;
  });
  return { ids: pieces.map(({ id }) => id), numbers };
}

export function unpack({ ids, numbers }: Places): { id: number; pose: Pose; reach: number; moved: boolean }[] {
  return ids.map((id, i) => {
    const at = NUMBERS * i, vector = (k: number) => new THREE.Vector3().fromArray(numbers, at + k), matrix = (k: number) => new THREE.Matrix3().fromArray(numbers, at + k);
    return { id, pose: { place: vector(0), turn: matrix(3), back: matrix(12), middle: vector(21) }, reach: numbers[at + 24]!, moved: numbers[at + 25] === 1 };
  });
}

// What was sent has no methods any more, and no longer the same identity.

const vectorOf = ({ x, y, z }: THREE.Vector3): THREE.Vector3 => new THREE.Vector3(x, y, z);
const matrixOf = ({ elements }: THREE.Matrix3): THREE.Matrix3 => new THREE.Matrix3().fromArray(elements);
export const sideOf = ({ normal, reach }: Side): Side => ({ normal: vectorOf(normal), reach });
const openingOf = (opening: Opening): Opening => ({ ...opening, side: sideOf(opening.side) });
export const airOf = ({ ball, ...level }: Air): Air => copyAir({ ...level, ball: ball && { ...ball, at: vectorOf(ball.at), speed: vectorOf(ball.speed) } });
export const formOf = (form: NonNullable<SentPocket["form"]>): NonNullable<SentPocket["form"]> => ({ ...form, openings: form.openings.map(openingOf), sides: form.sides.map(sideOf) });
export const portionOf = ({ place: { id, pose, reach }, openings, side, shift, ...rest }: Portion): Portion => ({
  ...rest, place: { id, reach, pose: { place: vectorOf(pose.place), turn: matrixOf(pose.turn), back: matrixOf(pose.back), middle: vectorOf(pose.middle) } },
  openings: openings.map(openingOf), side: sideOf(side), shift: vectorOf(shift),
});
const others: Level[] = [];
export function levelOf(sent: Level): Level {
  const known = [FINEST, ...LEVELS, ...others].find(({ scale, pace, most, thin }) => scale === sent.scale && pace === sent.pace && most === sent.most && thin === sent.thin);
  if (!known) others.push(sent);
  return known ?? sent;
}
