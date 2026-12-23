// The frozen reference with another kernel in it, and the test whether the jelly is still the same.
import type { Physics } from "../../../src/core/types.ts";
import type { Body } from "../../reference/physics/body.ts";
import { createPhysics } from "../../reference/physics/index.ts";
import type { Stiffness } from "../../reference/physics/material.ts";
import type { Pool } from "../../reference/physics/pool.ts";
import { FRAME, type Scenario } from "../../scenarios.ts";
import { type Field, type Kernel, numbers, type Precision } from "./kernel.ts";

export const DT = 1 / 720;

/** TypeScript hides these fields but JavaScript does not. The reference itself stays untouched. */
export interface Open extends Physics {
  readonly pool: Pool;
  readonly list: Body[];
  readonly stiffness: Stiffness;
  readonly contacts: { solve(dt: number, ahead: number): void; readonly tableCount: number };
  readonly welds: { solve(pool: Pool): void };
  readonly grabs: { solve(pool: Pool, dt: number, remaining: number, shear: number, gravity: number): void; readonly grabs: ReadonlyMap<number, unknown> };
  substep(remaining: number): void;
}
export const reference = (): Open => createPhysics() as unknown as Open;

/** The nodes at rest on a perfect grid. The shape holds them in single precision, which strains the reference by 1e-8. */
export function ideal({ shape: { lattice: { nodeRest, cellSize } } }: Body): Float64Array {
  return Float64Array.from(nodeRest, (r) => Math.round(r / cellSize) * cellSize);
}

/** Cells of a body that do not share their low side along x with the high side of the cell before. */
export function runsOf(cells: Uint32Array, first: number, end: number, opens: Uint8Array): number {
  let count = 0;
  for (let c = first; c < end; c++) {
    const follows = c > first && [0, 2, 4, 6].every((k) => cells[8 * c + k] === cells[8 * c - 8 + k + 1]);
    opens[c] = follows ? 0 : 1;
    count += opens[c];
  }
  return count;
}

/** The tables of a kernel and its state for all bodies of a pool, without places and shifts. */
export function fieldOf(kernel: Kernel, precision: Precision, pool: Pool, bodies: readonly Body[], stiffness: Stiffness): Field {
  const cells = pool.cellVolume.length, nodes = pool.invMass.length;
  const field: Field = {
    place: numbers(precision, 3 * nodes), shift: numbers(precision, 3 * nodes), inverse: numbers(precision, nodes),
    cells: pool.cells, opens: new Uint8Array(cells + 1).fill(1), offsets: new Uint8Array(cells),
    constants: numbers(precision, kernel.constantCount * cells), state: numbers(precision, kernel.stateCount * cells),
  };
  for (const body of bodies) {
    const { nodeRest, cellSize } = body.shape.lattice;
    const full = cellSize ** 3;
    for (let n = body.firstNode; n < body.firstNode + body.nodeCount; n++) field.inverse[n] = (pool.invMass[n] * full * kernel.shiftUnit) / kernel.impulseUnit;
    runsOf(pool.cells, body.firstCell, body.firstCell + body.cellCount, field.opens);
    for (let c = body.firstCell; c < body.firstCell + body.cellCount; c++) {
      const corner = 3 * (pool.cells[8 * c] - body.firstNode);
      const [i, j, k] = [0, 1, 2].map((axis) => Math.round(nodeRest[corner + axis] / cellSize) + 64);
      field.offsets[c] = kernel.offset(i, j, k) % kernel.period;
      const w = [...pool.cells.subarray(8 * c, 8 * c + 8)].map((n) => pool.invMass[n] * full);
      const mobility = Math.max(w.reduce((a, b) => a + b), 4.5 * Math.max(...w));
      field.constants.set(kernel.constants(stiffness, { volume: pool.cellVolume[c] / full, drag: pool.cellDrag[c], mobility }, DT, 1 / (4 * cellSize)), kernel.constantCount * c);
    }
  }
  for (let c = 0; c < cells; c++) for (let k = 0; k < 6; k++) field.state[kernel.stateCount * c + k] = 2 * pool.creep[6 * c + k] + (k < 3 ? 1 : 0);
  return field;
}

/**
 * The cells, gravity and the sum of the positions are worked out in the given precision. Contacts, grabs and welds stay
 * those of the reference in double precision, but what they return is rounded before the cells see it.
 */
export function swapped(kernel: Kernel, precision: Precision = "f32"): Open {
  const world = reference();
  const round = precision === "f32" ? Math.fround : (x: number) => x;
  let field: Field, creepArray: Float64Array | null = null, home = new Float64Array(0), lastStiffness = "";
  let turn = 0;
  const unit = kernel.shiftUnit;
  const homes = new Map<Body, readonly number[]>();

  const layOut = () => {
    const { pool, list, stiffness } = world;
    home = new Float64Array(3 * pool.invMass.length);
    for (const body of list) {
      const at = 3 * body.firstNode, grid = ideal(body);
      if (!homes.has(body)) homes.set(body, [0, 1, 2].map((k) => pool.x[at + k] - body.shape.lattice.nodeRest[k]));
      grid.forEach((r, i) => (home[at + i] = r + homes.get(body)![i % 3]));
    }
    field = fieldOf(kernel, precision, pool, list, stiffness);
    creepArray = pool.creep;
    turn = 0;
  };

  world.substep = (remaining) => {
    const { pool, list, stiffness } = world;
    const key = JSON.stringify(stiffness);
    if (creepArray !== pool.creep || key !== lastStiffness) { lastStiffness = key; layOut(); }
    const { x, prev, v } = pool;
    const { place, shift } = field;
    const awake = list.filter((body) => !body.asleep);
    for (const body of awake) {
      const scale = 1 / (4 * body.shape.lattice.cellSize);
      const fall = round(world.gravity * DT * DT * scale * unit);
      for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o++) {
        place[o] = (x[o] - home[o]) * scale;
        shift[o] = v[o] * DT * scale * unit;
        if (o % 3 === 1) shift[o] -= fall;
        prev[o] = home[o] + place[o] / scale;
      }
    }
    const publish = () => {
      for (const body of awake) {
        const size = 4 * body.shape.lattice.cellSize;
        for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o++) x[o] = home[o] + (place[o] + shift[o] / unit) * size;
      }
    };
    if (world.grabs.grabs.size > 0) {
      publish();
      world.grabs.solve(pool, DT, remaining, stiffness.shear, world.gravity);
      for (const body of awake) {
        const scale = unit / (4 * body.shape.lattice.cellSize);
        for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o++) shift[o] = (x[o] - prev[o]) * scale;
      }
    }
    for (const body of awake) kernel.sweep(field, body.firstCell, body.firstCell + body.cellCount, turn);
    turn++;
    publish();
    world.welds.solve(pool);
    world.contacts.solve(DT, remaining - DT);
    world.welds.solve(pool);
    for (const body of awake) for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o++) v[o] = (x[o] - prev[o]) / DT;
  };

  // The creep strain goes back to the pool, from where a cut carries it over to the pieces.
  const step = world.step.bind(world);
  world.step = (dt) => {
    step(dt);
    const { creep } = world.pool;
    if (creepArray !== creep) return;
    for (let c = 0; c < creep.length / 6; c++) {
      for (let k = 0; k < 6; k++) creep[6 * c + k] = (field.state[kernel.stateCount * c + k] - (k < 3 ? 1 : 0)) / 2;
    }
  };
  return world;
}

export type Track = readonly Float64Array[];
export function play(world: Open, scenario: Scenario): Track {
  scenario.setUp(world);
  return Array.from({ length: scenario.frames }, (_, f) => {
    scenario.act?.(world, f);
    world.step(FRAME);
    return world.pool.x.slice();
  });
}

export function gap(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return Infinity;
  let worst = 0;
  for (let o = 0; o < a.length; o += 3) {
    const square = (a[o] - b[o]) ** 2 + (a[o + 1] - b[o + 1]) ** 2 + (a[o + 2] - b[o + 2]) ** 2;
    if (!(square <= worst)) worst = Number.isNaN(square) ? Infinity : square;
  }
  return Math.sqrt(worst);
}

const truths = new Map<string, Track>();
/** The largest node error over the whole run. */
export function errorOf(kernel: Kernel, scenario: Scenario, precision: Precision = "f32"): number {
  let truth = truths.get(scenario.name);
  if (!truth) truths.set(scenario.name, (truth = play(reference(), scenario)));
  return Math.max(...play(swapped(kernel, precision), scenario).map((x, f) => gap(x, truth[f])));
}
