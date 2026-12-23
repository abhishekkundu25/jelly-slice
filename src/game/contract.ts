/**
 * What the parts of the game know of each other. Rules decide, the arena does it with real jelly and tells what
 * happened, and sound, picture and text only listen. Nobody else talks to anybody. Change it only together.
 */
import type { MouldId } from "../core/types";

export type JellyId = number;
export type LiquidId = "honey" | "cherry" | "raspberry";
/** Metres of the arena: x to the right, y up, seen from the front, with 0 in the middle of the picture. */
export interface Spot {
  readonly x: number;
  readonly y: number;
}

/** A jelly that the rules want in the air. */
export interface Toss {
  readonly id: JellyId;
  readonly mould: MouldId;
  readonly flavour: string;
  readonly liquid: LiquidId | null;
  /** 1 is as large as in Jelly Lab. */
  readonly size: number;
  /**
   * Where it enters, and where the top of its way is. While gravity is off it goes to `peak` within a second and hangs
   * there. How strong gravity is: `gravityOf` in tuning.ts, so that waves arrive in the shape they were written in.
   */
  readonly from: Spot;
  readonly peak: Spot;
  /** Turns in a second. */
  readonly spin: number;
  /** Not to be cut. */
  readonly hazard: boolean;
  /** Seconds of the simulation from now. The arena uses them to get ready. */
  readonly delay: number;
}

/** What points are for: a cut, a line of jellies in one stroke, what the star caught, or something special. */
export type Why = "cut" | "line" | "catch" | "extra";

/** What the rules tell the arena. */
export type Command =
  | { readonly kind: "toss"; readonly toss: Toss }
  /** How fast time runs, reached in `over` seconds. */
  | { readonly kind: "time"; readonly pace: number; readonly over: number }
  | { readonly kind: "gravity"; readonly on: boolean }
  /** Throws everything away, for a new round. */
  | { readonly kind: "clear" };

/** What happens, for everybody. Times are those of the simulation, in seconds. */
export type GameEvent =
  /** From the arena. */
  | { readonly kind: "tossed"; readonly time: number; readonly id: JellyId; readonly at: Spot; readonly size: number; readonly hazard: boolean }
  | {
      readonly kind: "cut";
      readonly time: number;
      /** The jelly that was tossed, also when it is a piece of it that was cut. */
      readonly id: JellyId;
      readonly stroke: number;
      /** On the way of the blade, beside the middle of the cut. */
      readonly at: Spot;
      /** Of the blade, in metres in a second. */
      readonly speed: number;
      /** Shares of the whole jelly: that of the piece, and those of the two parts. */
      readonly whole: number;
      readonly parts: readonly [number, number];
      /** How often that jelly has been cut, with this. */
      readonly depth: number;
      readonly liquid: LiquidId | null;
      readonly flavour: string;
      readonly hazard: boolean;
      /** Whether this cut has opened the pocket, with liquid in it. A cut can also pass beside the liquid. */
      readonly spills: boolean;
      /** The middle of the cut in the jelly. After a graze it is some way from `at`, else it is the same. */
      readonly nick: Spot;
    }
  /** The blade is over a jelly that it has not cut yet, fast enough to do so. Once for each jelly and stroke. */
  | { readonly kind: "touch"; readonly time: number; readonly id: JellyId; readonly at: Spot; readonly speed: number }
  /** The blade went through a piece that is too small to be cut, and it is gone. That pays nothing. */
  | { readonly kind: "burst"; readonly time: number; readonly id: JellyId; readonly at: Spot; readonly liquid: LiquidId | null; readonly flavour: string }
  | { readonly kind: "gush"; readonly time: number; readonly at: Spot; readonly liquid: LiquidId; readonly strength: number }
  /** It has left the picture for good. */
  | { readonly kind: "lost"; readonly time: number; readonly id: JellyId; readonly wasCut: boolean; readonly hazard: boolean }
  | { readonly kind: "splash"; readonly time: number; readonly at: Spot; readonly liquid: LiquidId | null; readonly strength: number }
  | { readonly kind: "stroke"; readonly time: number; readonly stroke: number; readonly phase: "start" | "end"; readonly at: Spot }
  /** Several times in a second, for a sound that follows the blade. */
  | { readonly kind: "blade"; readonly time: number; readonly at: Spot; readonly speed: number }
  /** From the rules. */
  | { readonly kind: "round"; readonly phase: "ready" | "start" | "over"; readonly score: number; readonly best: number }
  | { readonly kind: "score"; readonly score: number; readonly gain: number; readonly at: Spot; readonly word: string | null; readonly why: Why }
  /** From now on that hazard does harm. Before, since it was tossed, it breaks and nothing happens: no hand could stop for it yet. */
  | { readonly kind: "awake"; readonly id: JellyId; readonly at: Spot }
  | { readonly kind: "combo"; readonly count: number; readonly at: Spot }
  /** 0 to 1: how full the meter is that ends in a rush without gravity. */
  | { readonly kind: "charge"; readonly level: number }
  /** The star flies, and there are so many whole jellies now that it would catch. Each makes weightless longer. */
  | { readonly kind: "hold"; readonly count: number; readonly at: Spot }
  /** `cuts` is what was cut in it so far. */
  | { readonly kind: "rush"; readonly phase: "start" | "ending" | "end"; readonly seconds: number; readonly cuts: number }
  /** 0 to 1: how hard the game is now. Music and picture follow it. */
  | { readonly kind: "heat"; readonly level: number }
  /** The small feat that was next is done, see steps.ts. `text` is what it was called. */
  | { readonly kind: "step"; readonly id: string; readonly text: string; readonly at: Spot }
  /** A heart comes back. `left` is how many there are now. */
  | { readonly kind: "heart"; readonly left: number; readonly at: Spot }
  | { readonly kind: "miss"; readonly left: number; readonly at: Spot }
  | { readonly kind: "ouch"; readonly left: number; readonly at: Spot };

/** The world with real jelly in it. */
export interface Arena {
  /** Half the width and height of the picture. It changes with the window. */
  readonly half: Spot;
  /** Seconds of the simulation. */
  readonly time: number;
  do(command: Command): void;
  /** The blade goes from its last place to this one. */
  stroke(phase: "start" | "move" | "end", at: Spot): void;
  /** `dt` is real time. Returns what happened. */
  step(dt: number): readonly GameEvent[];
}

/** Pure: no clock, no page, and only random numbers from its own seed. */
export interface Rules {
  start(mode: string, seed: number, half: Spot): void;
  /** Gets everything that happened. Returns what is to be done, and what everybody should know. */
  step(dt: number, events: readonly GameEvent[]): { readonly commands: readonly Command[]; readonly events: readonly GameEvent[] };
}

/** Sound, picture effects and text on the screen. */
export interface Listener {
  hear(events: readonly GameEvent[], dt: number): void;
}
