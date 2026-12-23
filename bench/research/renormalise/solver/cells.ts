import type { Body } from "./body.ts";
import type { Law } from "./couplings.ts";

/** Numbers per cell: bend stiffness, softening of the gradient, drag. */
export const CELL_WORDS = 3;

/** Viscosity of an empty cell, relative to the shear stiffness, in seconds. As in the pool of the reference. */
const EMPTY_DRAG = 0.01;
export const dragOf = (fill: number): number => EMPTY_DRAG * (1 - Math.min(1, fill)) ** 4;

/**
 * A sweep corrects a cell by less than twice what it needs if the denominator has at least half of the bound.
 * The hourglasses keep the whole bound: with less, thin slivers at the edge of a jelly blow up in a pile.
 */
const STABLE = 0.6;

/** Sum of the inverse masses of the corners of a cell, and the bound that the reference uses instead of it. */
function mobilityOf({ nodeMass, shape: { lattice: { cells } } }: Pick<Body, "nodeMass" | "shape">, cell: number): [sum: number, bound: number] {
  let sum = 0, most = 0;
  for (let c = 8 * cell; c < 8 * cell + 8; c++) {
    const w = 1 / nodeMass[cells[c]];
    sum += w;
    most = Math.max(most, w);
  }
  return [sum, Math.max(sum, 4.5 * most)];
}

/**
 * How much one sweep softens each cell of a body, for a step of one second. A cell of stiffness C answers a uniform
 * strain with C / (1 + C dt² ease): its denominator has the bound, and its neighbours give back half of the sum.
 */
export function easeOf(body: Pick<Body, "cellCount" | "nodeMass" | "cellVolume" | "shape">): Float64Array {
  return Float64Array.from({ length: body.cellCount }, (_, cell) => {
    const [sum, bound] = mobilityOf(body, cell);
    return ((bound - sum / 2) * body.cellVolume[cell]) / (16 * body.shape.lattice.cellSize ** 2);
  });
}

/** What the elastic solver needs to know of each cell besides the law. Fixed until the material or the step changes. */
export function cellTable(body: Body, law: Law): Float64Array {
  const table = new Float64Array(CELL_WORDS * body.cellCount);
  const { inherited } = body, { fill, cellSize } = body.shape.lattice;
  if (!inherited) {
    for (let cell = 0; cell < body.cellCount; cell++) table.set([law.bending, 1, dragOf(fill[cell])], CELL_WORDS * cell);
    return table;
  }
  const { fine, factor, cellDrag } = inherited;
  const viscous = (2 * law.softeningViscosity) / law.softeningStep;
  const stiffness = 2 * (law.shear + law.slow) + viscous;
  // Volume of the fine cells in each cell, how soft one sweep makes them, and what is left of their stiffness.
  const volume = new Float64Array(body.cellCount), ease = new Float64Array(body.cellCount), firm = new Float64Array(body.cellCount);
  fine.wide.forEach((cell, i) => {
    const softer = law.softeningStep ** 2 * fine.ease[i];
    volume[cell] += fine.volume[i];
    ease[cell] += fine.volume[i] * softer;
    firm[cell] += fine.volume[i] / (1 + stiffness * softer);
  });
  for (let cell = 0; cell < body.cellCount; cell++) {
    const kept = firm[cell] / volume[cell];
    // The denominators are chosen so that a uniform strain meets the same force as in the fine cells.
    const [sum, bound] = mobilityOf(body, cell);
    const scale = (law.step ** 2 * body.cellVolume[cell] * law.stiffening) / (16 * cellSize ** 2);
    const wanted = (1 / kept - 1) / stiffness;
    const gradient = Math.max((wanted + (scale * sum) / 2) / (scale * bound), STABLE);
    // A bend of the wide cell strains the fine cells, whose middles spread by (1 - 1 / factor²) / 3, and bends them.
    const strained = law.solidBending * (1 - 1 / factor ** 2) * (1 + law.slow / law.shear) * kept;
    const bent = law.bending / (1 + (4 * ease[cell] * law.bending * (law.shear + viscous)) / volume[cell]) / factor ** 2;
    table.set([strained + bent, gradient, cellDrag[cell]], CELL_WORDS * cell);
  }
  return table;
}
