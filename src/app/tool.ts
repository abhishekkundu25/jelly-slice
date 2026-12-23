import type { Audio } from "../audio";
import type { ToolCollider } from "../core/types";
import type { Stage, ToolVisual } from "../render";
import type { Lab } from "./lab";
import type { View } from "./view";

export interface Bench {
  readonly lab: Lab;
  readonly view: View;
  readonly stage: Stage;
  readonly audio: Audio;
}

export interface Pointer {
  x: number;
  y: number;
}

/** What a touch leaves on the screen for a moment, in pixels, with the time of `performance.now()` for each part. */
export interface Marks {
  /** Where the pointer was. `first` starts a new swipe. */
  readonly points: (Pointer & { readonly time: number; readonly first?: true })[];
  readonly cuts: { readonly from: Pointer; readonly to: Pointer; readonly time: number }[];
  readonly pokes: (Pointer & { readonly time: number })[];
}

/** One way to touch the jelly. The app calls `press`, `drag` and `lift` for one pointer at a time. */
export interface Tool {
  readonly hint: string;
  /** True once the user has done what the hint says. */
  readonly learned: boolean;
  /** Returns false when the press missed, so that the drag orbits the camera instead. */
  press(at: Pointer): boolean;
  drag(at: Pointer): void;
  lift(): void;
  /** Called every frame before physics. `at` is null when no pointer is over the scene. */
  update(dt: number, at: Pointer | null): void;
  /** Called every frame after physics. The moment to say which cuts the next `update` may make. */
  expect?(): void;
  readonly visual: ToolVisual;
  readonly marks?: Marks;
  /** For tools that show nothing themselves. */
  readonly cursor?: string;
  readonly colliders: readonly ToolCollider[];
  /** Loudness of continuous sound, 0 to 1. */
  readonly squish: number;
  readonly slice: number;
}
