import type { BodyShape } from "../core/types.ts";
import { fetch, openWorkshop, put } from "../wasm/workshop.ts";

/** Bytes of `Shape` in native/src/body.rs. */
const SHAPE_SIZE = 64;

/** What `Body` needs to know about a shape. See there for what each list holds. */
export interface Derived {
  readonly mass: number;
  readonly nodeMass: Float64Array;
  /** What its stiffness is in proportion to. */
  readonly cellVolume: Float64Array;
  readonly seamless: Uint32Array;
  readonly ringStart: Uint32Array;
  readonly ringTriangles: Uint32Array;
  readonly cellTriangleStart: Uint32Array;
  readonly cellTriangles: Uint32Array;
  readonly contacts: Uint32Array;
  readonly sparseContacts: number;
  readonly contactArea: Float64Array;
}

/** How much of its stiffness a cell keeps when it is all liquid. The weight stays. */
const LIQUID = 0.08;

const known = new WeakMap<BodyShape, Derived>();

/** Takes over what another thread has worked out for its copy of the shape. */
export function remember(shape: BodyShape, derived: Derived): void {
  known.set(shape, derived);
}

/** Works out everything that follows from the rest shape alone, in native/src/body.rs. */
export function derive(shape: BodyShape): Derived {
  const before = known.get(shape);
  if (before) return before;
  const kernel = openWorkshop();
  const { surface, lattice, embedding } = shape;
  const [vertices, triangles, nodes, cells] = [embedding.cell.length, surface.indices.length / 3, lattice.nodeRest.length / 3, lattice.fill.length];
  const lists = [surface.rest, surface.restNormal, surface.indices, embedding.cell, embedding.uvw, lattice.cells, lattice.fill];
  const words = [vertices, triangles, nodes, cells, ...lists.map((list) => put(kernel, list))];
  const input = kernel.take_arena(SHAPE_SIZE);
  new Float64Array(kernel.memory.buffer, input, 2).set([lattice.cellSize, lattice.cellSize ** 3]);
  new Uint32Array(kernel.memory.buffer, input + 16, words.length).set(words);
  const output = kernel.derive_body(input);

  const [mass] = new Float64Array(kernel.memory.buffer, output, 1);
  const [
    contacts, sparseContacts, nodeMass, cellVolume, seamless, ringStart, ringTriangles, cellTriangleStart, cellTriangles, contact, contactArea,
  ] = new Uint32Array(kernel.memory.buffer, output + 8, 11);
  const derived: Derived = {
    mass,
    nodeMass: fetch(kernel, Float64Array, nodeMass, nodes),
    cellVolume: fetch(kernel, Float64Array, cellVolume, cells),
    seamless: fetch(kernel, Uint32Array, seamless, vertices),
    ringStart: fetch(kernel, Uint32Array, ringStart, vertices + 1),
    ringTriangles: fetch(kernel, Uint32Array, ringTriangles, 3 * triangles),
    cellTriangleStart: fetch(kernel, Uint32Array, cellTriangleStart, cells + 1),
    cellTriangles: fetch(kernel, Uint32Array, cellTriangles, triangles),
    contacts: fetch(kernel, Uint32Array, contact, contacts),
    sparseContacts,
    contactArea: fetch(kernel, Float64Array, contactArea, contacts),
  };
  lattice.liquid?.forEach((share, cell) => (derived.cellVolume[cell] *= 1 - (1 - LIQUID) * share));
  known.set(shape, derived);
  return derived;
}
