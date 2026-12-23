import type { BodyShape, BodyState, CutPiece, CutPlane, CutResult, Lattice, Vec3, WeldPair } from "../core/types.ts";
import { SURFACE_SPACING } from "./mould.ts";
import { fetch, openWorkshop, put } from "../wasm/workshop.ts";

/** Bytes of `Input` and `Piece` in native/src/cut. */
const INPUT_SIZE = 240;
const PIECE_SIZE = 72;

/** The cosine and sine of 256 directions. */
const DIRECTIONS = Float64Array.from({ length: 512 }, (_, i) => {
  const angle = ((i >> 1) / 256) * 2 * Math.PI;
  return i & 1 ? Math.sin(angle) : Math.cos(angle);
});

/**
 * Cuts the body along the plane, as it is deformed now. Returns null when there is nothing to cut off.
 * The work is done in native/src/cut.
 */
export function cutBody(state: BodyState, plane: CutPlane): CutResult | null {
  if (!state.position.every(Number.isFinite)) return null;
  const kernel = openWorkshop();
  const { surface, lattice, embedding } = state.shape;
  const lists = [
    surface.rest, surface.restNormal, surface.kind, surface.indices, embedding.cell, embedding.uvw,
    lattice.nodeRest, lattice.cells, state.position,
  ].map((list) => put(kernel, list));
  const directions = put(kernel, DIRECTIONS);
  const input = kernel.take_arena(INPUT_SIZE);
  const numbers = [lattice.cellSize, lattice.cellSize ** 3, spacingOf(state.shape), ...fractureOf(plane)];
  new Float64Array(kernel.memory.buffer, input, numbers.length).set(numbers);
  const words = [
    directions, plane.seed,
    surface.kind.length, surface.indices.length / 3, lattice.nodeRest.length / 3, lattice.fill.length, ...lists,
  ];
  new Uint32Array(kernel.memory.buffer, input + 8 * numbers.length, words.length).set(words);
  const output = kernel.cut_body(input);
  if (output === 0) return null;

  const wet = lattice.liquid && wetCubes(lattice, lattice.liquid);
  const [pieceCount, firstPiece, weldCount, firstWeld] = new Uint32Array(kernel.memory.buffer, output, 4);
  const pieces = Array.from({ length: pieceCount }, (_, i): CutPiece => {
    const at = firstPiece + i * PIECE_SIZE;
    const [volume] = new Float64Array(kernel.memory.buffer, at, 1);
    const [
      side, vertices, triangles, nodes, cells,
      rest, restNormal, kind, indices, cell, uvw, nodeRest, corners, fill, sourceNode,
    ] = new Int32Array(kernel.memory.buffer, at + 8, 15);
    return {
      shape: {
        surface: {
          rest: fetch(kernel, Float32Array, rest, 3 * vertices),
          restNormal: fetch(kernel, Float32Array, restNormal, 3 * vertices),
          kind: fetch(kernel, Uint8Array, kind, vertices),
          indices: fetch(kernel, Uint32Array, indices, 3 * triangles),
          ...(surface.spacing && { spacing: surface.spacing }),
        },
        lattice: {
          cellSize: lattice.cellSize,
          nodeRest: fetch(kernel, Float32Array, nodeRest, 3 * nodes),
          cells: fetch(kernel, Uint32Array, corners, 8 * cells),
          fill: fetch(kernel, Float32Array, fill, cells),
          ...(wet && { liquid: liquidIn(wet, fetch(kernel, Float32Array, nodeRest, 3 * nodes), fetch(kernel, Uint32Array, corners, 8 * cells)) }),
        },
        embedding: { cell: fetch(kernel, Uint32Array, cell, vertices), uvw: fetch(kernel, Float32Array, uvw, 3 * vertices) },
        volume,
      },
      sourceNode: fetch(kernel, Uint32Array, sourceNode, nodes),
      side: side as 1 | -1,
    };
  });
  const ends = new Uint32Array(kernel.memory.buffer, firstWeld, 4 * weldCount);
  const welds: WeldPair[] = [];
  for (let i = 0; i < ends.length; i += 4) welds.push({ pieceA: ends[i], nodeA: ends[i + 1], pieceB: ends[i + 2], nodeB: ends[i + 3] });
  return { pieces, welds };
}

/** The typical edge length of its triangles. A piece has it from the body it was cut from. */
const spacingOf = ({ surface: { spacing = SURFACE_SPACING } }: BodyShape): number => spacing;

/** How much of each cube of a lattice is liquid. */
function wetCubes({ nodeRest, cells }: Lattice, liquid: Float32Array): Map<number, number> {
  return new Map(Array.from(liquid, (share, cell) => [cubeOf(nodeRest, cells[8 * cell]!), share]));
}

/** The same for the cells of a piece, which are where they were. */
const liquidIn = (wet: ReadonlyMap<number, number>, nodeRest: Float32Array, cells: Uint32Array): Float32Array =>
  Float32Array.from({ length: cells.length / 8 }, (_, cell) => wet.get(cubeOf(nodeRest, cells[8 * cell]!)) ?? 0);

/** A number for the place of a node at rest. No cell is smaller than a hundredth, and no jelly wider than ten units. */
const cubeOf = (nodeRest: Float32Array, node: number): number =>
  (Math.round(100 * nodeRest[3 * node]!) + 1024) * 4194304 + (Math.round(100 * nodeRest[3 * node + 1]!) + 1024) * 2048 + Math.round(100 * nodeRest[3 * node + 2]!) + 1024;

/** The numbers of `Fracture` in native/src/cut/fracture.rs. */
function fractureOf({ origin, normal, roughness, seed }: CutPlane): number[] {
  const [x, y, z] = normal;
  const sign = z < 0 ? -1 : 1;
  const a = -1 / (sign + z);
  const b = x * y * a;
  const tangentU: Vec3 = [1 + sign * x * x * a, sign * b, -sign * x];
  const tangentV: Vec3 = [b, sign + y * y * a, -y];
  const angle = (hash(1, 2, seed) / 256) * 2 * Math.PI;
  const away = 0.9 + 0.5 * (hash(3, 4, seed) / 256);
  const focus = [Math.cos(angle) * away, Math.sin(angle) * away];
  return [...origin, ...normal, ...tangentU, ...tangentV, Math.max(0, roughness), roughness * 1.5, ...focus];
}

/** A repeatable integer from 0 to 255. The same as in native/src/cut/fracture.rs. */
function hash(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return (h ^ (h >>> 15)) & 255;
}
