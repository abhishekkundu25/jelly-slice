export interface Material {
  /** 0 = very soft, barely set. 1 = firm gummy. */
  firmness: number;
  /** 0 = rings for a long time. 1 = dead. */
  damping: number;
}

const DEFAULT_MATERIAL: Material = { firmness: 0.4, damping: 0.25 };

/** Lame-style coefficients for density 1, in units of velocity squared. */
export interface Stiffness {
  shear: number;
  bulk: number;
  viscosity: number;
  /** Extra shear stiffness that only resists fast motion, and relaxes when a strain is held. */
  slow: number;
}

const SHEAR_AT_ZERO = 90;
const SHEAR_RANGE = 80;
const BULK_FLOOR = 18000;

export function stiffnessOf(material: Material, out: Stiffness): void {
  const firmness = clamp(material.firmness, 0, 1, DEFAULT_MATERIAL.firmness);
  const damping = clamp(material.damping, 0, 1, DEFAULT_MATERIAL.damping);
  out.shear = SHEAR_AT_ZERO * SHEAR_RANGE ** firmness;
  out.bulk = BULK_FLOOR + 8 * out.shear;
  out.slow = out.shear * damping;
  // The square root keeps the damping ratio of the main wobble independent of firmness.
  out.viscosity = 0.25 * Math.sqrt(out.shear) * damping ** 2.3;
}

function clamp(value: number, low: number, high: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;
}
