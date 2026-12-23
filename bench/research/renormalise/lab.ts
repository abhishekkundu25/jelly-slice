// Runs scenes on the reference, on its harmless variants and on coarse jellies.
import type { BodyShape, MouldId } from "../../../src/core/types.ts";
import { createMould } from "../../../src/geometry/index.ts";
import { createPhysics as createReference } from "../../reference/physics/index.ts";
import { random, type Engine, type Scene } from "./scenes.ts";
import { Adaptive } from "./solver/adaptive.ts";
import { coarsen } from "./solver/coarsen.ts";
import { REFERENCE_CELL, REFERENCE_RATE, renormalised, type Rule } from "./solver/couplings.ts";
import { createPhysics } from "./solver/index.ts";
import { judge, judgeCrowd, record, RUNS, summarise, type Finding, type Summary, type Track } from "./standard.ts";

export type Maker = () => Engine;

export const reference: Maker = () => ({ physics: createReference(), shape: (id) => createMould(id, REFERENCE_CELL) });

const reordered = new Map<string, BodyShape>();

/** The same jelly with its cells in another order, so that the sweep runs differently. */
function reorder(id: MouldId, name: string, key: (cell: number) => number): BodyShape {
  const known = reordered.get(id + name);
  if (known) return known;
  const shape = createMould(id, REFERENCE_CELL);
  const { lattice, embedding } = shape;
  const order = Array.from(lattice.fill, (_, cell) => cell).map((cell) => [key(cell), cell]).sort((a, b) => a[0] - b[0]).map(([, cell]) => cell);
  const place = new Uint32Array(order.length);
  order.forEach((cell, at) => (place[cell] = at));
  const made: BodyShape = {
    ...shape,
    lattice: { ...lattice, cells: Uint32Array.from(order.flatMap((cell) => [...lattice.cells.subarray(8 * cell, 8 * cell + 8)])), fill: Float32Array.from(order, (cell) => lattice.fill[cell]) },
    embedding: { ...embedding, cell: embedding.cell.map((cell) => place[cell]) },
  };
  reordered.set(id + name, made);
  return made;
}

const NUDGE = 0.01;
export const HARMLESS: Readonly<Record<string, { make: Maker; nudge?: number }>> = {
  nudge: { make: reference, nudge: NUDGE },
  "reverse order": { make: () => ({ physics: createReference(), shape: (id) => reorder(id, "reverse", (cell) => -cell) }) },
  "shuffled order": { make: () => {
    const next = random(3);
    return { physics: createReference(), shape: (id) => reorder(id, "shuffled", next) };
  } },
  "8 substeps": { make: () => ({ physics: createPhysics(480), shape: (id) => createMould(id, REFERENCE_CELL) }) },
  "24 substeps": { make: () => ({ physics: createPhysics(1440), shape: (id) => createMould(id, REFERENCE_CELL) }) },
};

/** What a player changes with a slider. Applied on top of the material of the scene. */
export const NOTICEABLE: Readonly<Record<string, readonly [firmness: number, damping: number]>> = {
  "firmness +0.1": [0.1, 0], "firmness -0.1": [-0.1, 0], "damping +0.1": [0, 0.1], "damping -0.1": [0, -0.1],
};

/** A jelly on cells `factor` times wider, with that many times longer steps. */
export const coarse = (factor = 2, rate = REFERENCE_RATE / factor, rule: Rule = renormalised): Maker =>
  () => ({ physics: createPhysics(rate, rule), shape: (id) => coarsen(createMould(id, REFERENCE_CELL), factor) });

/** Wide cells for jelly that is left alone, and fine ones where a hand or a blade is. */
export const adaptive = (leastCells?: number): Maker => () => ({ physics: new Adaptive(leastCells), shape: (id) => createMould(id, REFERENCE_CELL) });

/** What a coarse jelly is without this work: wide cells of their own, and the constants of the reference. */
export const naive = (factor: number, rate: number): Maker =>
  () => ({ physics: createPhysics(rate), shape: (id) => createMould(id, REFERENCE_CELL * factor) });

const tracks = new Map<Scene, Track>();
export function truth(scene: Scene): Track {
  let track = tracks.get(scene);
  if (!track) tracks.set(scene, (track = record(scene, reference())));
  return track;
}

export const hold = (scene: Scene, make: Maker, nudge = 0): Finding[] => judge(scene, truth(scene), record(scene, make(), nudge));

const crowds = new Map<string, Summary[]>();
export function crowd(scene: Scene, make: Maker, runs = RUNS, first = 1): Summary[] {
  return Array.from({ length: runs }, (_, i) => summarise(scene, make(), first + i));
}
export function holdCrowd(scene: Scene, make: Maker, runs = RUNS): Finding[] {
  let known = crowds.get(scene.name);
  if (!known) crowds.set(scene.name, (known = crowd(scene, reference, runs)));
  return judgeCrowd(known, crowd(scene, make, runs, 1001));
}

export const worst = (findings: readonly Finding[]): Finding => findings.reduce((a, b) => (b.share > a.share || Number.isNaN(b.share) ? b : a));
export const failed = (findings: readonly Finding[]): Finding[] => findings.filter((f) => !(f.share <= 1));
export { REFERENCE_CELL, REFERENCE_RATE };
