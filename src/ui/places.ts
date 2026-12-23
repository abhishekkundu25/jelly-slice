/** Where things stand in the picture, by its shape. The styles have the same three under `data-shape`. */
import type { Spot } from "../game/contract";

/** A phone held upright, one held sideways, and everything else. */
export type Shape = "tall" | "low" | "wide";

export const shapeOf = (width: number, height: number): Shape => (width < 0.8 * height ? "tall" : height < 520 ? "low" : "wide");

/** How much larger than on a phone numbers and words are, so that they stay as easy to read on a large screen. */
export const zoomOf = (width: number, height: number): number => Math.min(1.8, Math.max(1, Math.min(width, height) / 670));

export interface Place {
  readonly at: Spot;
  /** 1 is as large as in Jelly Lab. */
  readonly size: number;
}

/** Where the jelly waits that starts a round, and the smaller one for the round of the day. Metres of the arena. index.html has the first one as well. */
export function placesOf(shape: Shape, half: Spot): { readonly start: Place; readonly day: Place } {
  const at = (u: number, v: number, size: number): Place => ({ at: { x: u * half.x, y: v * half.y }, size });
  switch (shape) {
    case "tall":
      return { start: at(0, -0.2, Math.min(0.42 * half.x, 0.25 * half.y)), day: at(0.52, -0.76, Math.min(0.2 * half.x, 0.13 * half.y)) };
    case "low":
      return { start: at(0.36, 0, 1.75), day: at(0.8, -0.5, 0.75) };
    case "wide":
      return { start: at(0, -0.4, 1.35), day: at(Math.min(0.62, 5 / half.x), -0.55, 0.6) };
  }
}

/**
 * The tops of the ways of the jellies that celebrate a new best, in metres. They stay beside or below the words of the
 * card: below them on a phone, to both sides on a wide screen, and on the free side of one that is held sideways.
 */
export function fountainOf(shape: Shape, half: Spot): readonly Spot[] {
  const tops: Record<Shape, readonly (readonly [number, number])[]> = {
    tall: [[-0.78, 0.02], [-0.5, -0.04], [0.5, -0.04], [0.78, 0.02]],
    low: [[0.29, 0.55], [0.42, 0.75], [0.57, 0.75], [0.74, 0.5]],
    wide: [[-0.8, 0.3], [-0.55, 0.6], [0.55, 0.6], [0.8, 0.3]],
  };
  return tops[shape].map(([u, v]) => ({ x: u * half.x, y: v * half.y }));
}
