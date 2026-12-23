/** How a liquid moves. All of them are thick: they creep, stretch into threads and come to rest in a layer. */
export interface Thickness {
  /** Speed at which it runs out of an opening, per unit of depth. */
  readonly pour: number;
  /** Its kinematic viscosity, and its surface tension by its density, for loose liquid. */
  readonly thick: number;
  readonly tension: number;
  /** How readily it spreads on the table, and the depth at which it no longer does. */
  readonly spread: number;
  readonly stand: number;
  /** How much of a wave in it is left after a radian, as the damping ratio. */
  readonly damping: number;
}

const HONEY: Thickness = { pour: 1.4, thick: 0.5, tension: 0.3, spread: 260, stand: 0.052, damping: 0.62 };

/** By the id of the flavour. */
const KINDS: Record<string, Thickness> = {
  honey: HONEY,
  cherry: { pour: 2, thick: 0.15, tension: 0.3, spread: 420, stand: 0.042, damping: 0.42 },
  raspberry: { pour: 2.8, thick: 0.05, tension: 0.3, spread: 600, stand: 0.036, damping: 0.3 },
};

export const thicknessOf = (liquid: string): Thickness => KINDS[liquid] ?? HONEY;
