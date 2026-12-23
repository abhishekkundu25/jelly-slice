import type { Stiffness } from "../../../reference/physics/material.ts";

/** What the reference uses, and what the material is given for. */
export const REFERENCE_CELL = 0.17, REFERENCE_RATE = 720, SUBSTEP = 1 / REFERENCE_RATE;

/** The constants of the elastic law for cells of one width and one step. */
export interface Law extends Stiffness {
  /** Seconds for the creep strain to catch up. */
  readonly creepTime: number;
  /** Stiffness of the hourglass modes, relative to shear. */
  readonly bending: number;
  readonly warping: number;
  /** Bend stiffness of jelly that fills a wide cell. */
  readonly solidBending: number;
  readonly hourglassViscosity: number;
  /** Factor on all stresses, against the softness of wide cells to short waves. */
  readonly stiffening: number;
  /** Seconds of a step. */
  readonly step: number;
  /** Viscosity and step for the denominators, which set how much one sweep softens the jelly. */
  readonly softeningViscosity: number;
  readonly softeningStep: number;
}

export type Rule = (material: Stiffness, cellSize: number, dt: number) => Law;

/** What a share taken in every substep of the reference is in a step of `dt`. */
export const perStep = (share: number, dt: number): number => (dt === SUBSTEP ? share : 1 - (1 - share) ** (dt / SUBSTEP));

/** The constants of the reference. */
export const lawOf: Rule = (material, _cellSize, dt) => ({
  ...material, creepTime: 0.1, bending: 1.5, warping: 0.05, solidBending: 0, hourglassViscosity: material.viscosity,
  stiffening: 1, step: dt, softeningViscosity: material.viscosity, softeningStep: dt,
});

/** In the units of `bending`. Fine cells have 1.5, which keeps them in shape and is not derived from the material. */
const SOLID_BENDING = 1 / 3;
/** The slowest waves in a whole mould are about this long: twice its height or its width. */
const WAVE = 2.4;
/** How much slower a cell of this width makes that wave. */
const lag = (cellSize: number): number => Math.sin((Math.PI * cellSize) / WAVE) / ((Math.PI * cellSize) / WAVE);

/**
 * The constants of the reference on wider cells and with another step.
 *
 * - Damping: the sweep takes the forces at the place where the step would end, a whole step ahead. That acts as a
 *   viscosity of (shear + slow) dt. A longer step has more of it, so the material gets less. The result may be negative:
 *   the sum is what the jelly has, and it is the same as in the reference.
 * - Softening: one sweep does not converge, and what is missing makes the jelly soft by an amount that belongs to the
 *   reference. `cellTable` keeps it, for which it needs the viscosity and the step of the reference.
 * - Hourglasses: bending of a wide cell is strain of the fine cells in it, see `cellTable`. Stress a step ahead weighs
 *   half as much there.
 * - Waves: a chain of wide cells is softer to a wave of finite length, by the square of a sinc.
 * - Creep follows in time and not in steps.
 */
export const renormalised: Rule = (material, cellSize, dt) => {
  const ahead = (material.shear + material.slow) * (dt - SUBSTEP);
  return {
    ...lawOf(material, cellSize, dt),
    viscosity: material.viscosity - ahead,
    hourglassViscosity: material.viscosity - ahead / 2,
    solidBending: SOLID_BENDING,
    stiffening: (lag(REFERENCE_CELL) / lag(cellSize)) ** 2,
    softeningStep: SUBSTEP,
  };
};
