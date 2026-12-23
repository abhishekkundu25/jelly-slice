import type { Recipe } from "../audio/larder.ts";
import type { Loops } from "../audio/loops.ts";
import type { Samples } from "../audio/sounds.ts";
import type { BodyShape, CutPlane, CutResult, ImpactEvent, MouldId } from "../core/types.ts";
import type { Derived } from "../physics/derive.ts";
import type { Moment } from "../physics/index.ts";

/** Shapes never change, so each is sent once and goes by a number from then on. The worker's own numbers are negative. */
export type ShapeKey = number;

/** From the page to the worker. */
export type Order =
  | { readonly kind: "shape"; readonly key: ShapeKey; readonly shape: BodyShape }
  | { readonly kind: "forget"; readonly key: ShapeKey }
  /** Work out how these bodies go on by themselves, one step for every number of substeps. */
  | {
      readonly kind: "follow";
      readonly course: number;
      readonly bodies: readonly { readonly id: number; readonly key: ShapeKey }[];
      readonly gravity: number;
      readonly material: { readonly firmness: number; readonly damping: number; readonly tearStretch: number };
      readonly moment: Moment;
      /** A cut that is made before the first step. Its answer comes like that of a `cut`. */
      readonly cut: { readonly job: number; readonly id: number; readonly plane: CutPlane } | null;
      readonly counts: readonly number[];
    }
  /** The page has done `done` steps of the course and wants these as well. Blocks it is done with come back. */
  | { readonly kind: "more"; readonly done: number; readonly counts: readonly number[]; readonly used: readonly ArrayBuffer[] }
  /** Something touched the jelly, so nobody will ask for the rest of the course. */
  | { readonly kind: "stop" }
  /** A later order for the same shape takes the place of an earlier one. */
  | { readonly kind: "cut"; readonly job: number; readonly key: ShapeKey; readonly position: Float32Array; readonly plane: CutPlane }
  | { readonly kind: "mould"; readonly mould: MouldId }
  /** An urgent sound will be heard within a few frames. */
  | { readonly kind: "sound"; readonly recipe: Recipe; readonly urgent: boolean }
  | { readonly kind: "loops" };

export interface StepReport extends Moment {
  readonly kind: "step";
  readonly course: number;
  /** Steps of the course before this one. */
  readonly index: number;
  readonly count: number;
  readonly impacts: readonly ImpactEvent[];
  /** The bodies that move, in the order of `skins`, which holds the positions and then the normals of each. */
  readonly moving: readonly number[];
  readonly skins: ArrayBuffer;
}

/** From the worker to the page. */
export type Report =
  | StepReport
  | {
      readonly kind: "cut";
      readonly job: number;
      readonly result: CutResult | null;
      /** One of each per piece. */
      readonly keys: readonly ShapeKey[];
      readonly derived: readonly Derived[];
    }
  | { readonly kind: "mould"; readonly mould: MouldId; readonly shape: BodyShape; readonly key: ShapeKey; readonly derived: Derived }
  | { readonly kind: "sound"; readonly recipe: Recipe; readonly samples: Samples }
  | { readonly kind: "loops"; readonly loops: Loops }
  /** It has been loaded and begins with the first jelly. */
  | { readonly kind: "awake" };
