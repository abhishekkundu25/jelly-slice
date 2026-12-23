import type { Lattice } from "../../../src/core/types.ts";

const known = new WeakMap<Lattice, number[][]>();

/**
 * The cells sorted by level. The level of a cell is one more than the highest among the earlier cells that
 * share a node with it, so the cells of one level share none. Doing them in any order, or at once, gives
 * the same bits as the sequential sweep.
 */
export function levelsOf(lattice: Lattice): readonly (readonly number[])[] {
  let levels = known.get(lattice);
  if (levels) return levels;
  known.set(lattice, (levels = []));
  const { cells, nodeRest } = lattice;
  const next = new Uint32Array(nodeRest.length / 3);
  for (let c = 0; c < cells.length; c += 8) {
    let level = 0;
    for (let k = 0; k < 8; k++) level = Math.max(level, next[cells[c + k]]);
    for (let k = 0; k < 8; k++) next[cells[c + k]] = level + 1;
    (levels[level] ??= []).push(c / 8);
  }
  return levels;
}
