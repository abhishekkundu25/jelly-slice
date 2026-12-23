/**
 * The size of the grinder, shared by its picture and its physics. Lengths are world units relative to
 * the middle of its foot on the table. The machine faces +z, where the cubes come out.
 */
export const GRINDER = {
  /** The open top of the funnel: half width in x and z, and its height. */
  mouth: { half: 1.2, y: 2.15 },
  /** Where the funnel meets the rollers. */
  throat: { half: 0.62, y: 1.35 },
  /** Two toothed rollers along z whose axes lie at x = ±offset. They turn inwards. */
  rollers: { offset: 0.33, radius: 0.31, y: 1.22 },
  /** The closed box below the funnel. */
  body: { half: 0.78, top: 1.3 },
  /** Middle of the opening in the front face, and the half size of that opening. */
  chute: { y: 0.42, z: 0.78, halfWidth: 0.42, halfHeight: 0.27 },
  /** Where it stands. */
  place: [-2.15, 0, -0.35],
} as const;
