import type { BodyShape, DeformedSurface, Lattice } from "../core/types.ts";
import { Heap } from "../wasm/heap.ts";

/** Shapes come and go with every cut. Beyond this many bytes the memory starts again from nothing. */
const MOST_BYTES = 64 * 2 ** 20;
/** Words per node of `Around`, and floats per node of a frame, in native/src/deform.rs. */
const AROUND_SIZE = 10;
const FRAME_SIZE = 12;

/** Addresses in the memory of the kernel. */
interface Skin {
  readonly around: number;
  readonly nodes: number;
  readonly scratch: number;
  readonly cells: number;
  readonly cell: number;
  readonly uvw: number;
  readonly restNormal: number;
  readonly position: number;
  readonly normal: number;
}

let skins = new WeakMap<BodyShape, Skin>();
let heap: Heap | undefined;

/**
 * Moves the surface with the nodes. The sums run in single precision, because the solver never reads the
 * surface: it is drawn, and tools aim at it. Compared with double precision it is off by less than 1e-6 units.
 */
export function deformSurface(shape: BodyShape, nodePosition: Float32Array, out: DeformedSurface): void {
  heap ??= new Heap({});
  const skin = skins.get(shape) ?? load(heap, shape);
  const { kernel } = heap;
  const { lattice, surface } = shape;
  const count = surface.rest.length;
  new Float32Array(kernel.memory.buffer, skin.nodes, nodePosition.length).set(nodePosition);
  kernel.deform(
    skin.around, nodePosition.length / 3, skin.nodes, lattice.cellSize, skin.scratch,
    skin.cells, skin.cell, skin.uvw, skin.restNormal, count / 3, skin.position, skin.normal,
  );
  out.position.set(new Float32Array(kernel.memory.buffer, skin.position, count));
  out.normal.set(new Float32Array(kernel.memory.buffer, skin.normal, count));
}

function load(heap: Heap, shape: BodyShape): Skin {
  const { lattice, embedding, surface } = shape;
  const nodeCount = lattice.nodeRest.length / 3;
  if (heap.used > MOST_BYTES) {
    heap.reset();
    skins = new WeakMap();
  }
  const floats = (from: ArrayLike<number>) => {
    const block = heap.take(Float32Array, from.length);
    block.set(from);
    return block.byteOffset;
  };
  const words = (from: ArrayLike<number>) => {
    const block = heap.take(Uint32Array, from.length);
    block.set(from);
    return block.byteOffset;
  };
  const skin: Skin = {
    around: words(neighbours(lattice)),
    nodes: heap.take(Float32Array, 3 * nodeCount).byteOffset,
    scratch: heap.take(Float32Array, FRAME_SIZE * nodeCount).byteOffset,
    cells: words(lattice.cells),
    cell: words(embedding.cell),
    uvw: floats(embedding.uvw),
    restNormal: floats(surface.restNormal),
    position: heap.take(Float32Array, surface.rest.length).byteOffset,
    normal: heap.take(Float32Array, surface.rest.length).byteOffset,
  };
  skins.set(shape, skin);
  return skin;
}

/**
 * For every node the lattice edges that `node_frames` in native/src/cut/frames.rs ends up with: the other end forward and backward
 * along each axis, or the node itself where there is none, and one over the number of edges per axis.
 */
function neighbours({ cells, nodeRest }: Lattice): Uint32Array {
  const nodeCount = nodeRest.length / 3;
  const out = new Uint32Array(AROUND_SIZE * nodeCount);
  const shares = new Float32Array(out.buffer);
  for (let n = 0; n < nodeCount; n++) out.fill(n, AROUND_SIZE * n, AROUND_SIZE * n + 6);
  for (let c = 0; c < cells.length; c += 8) {
    for (let axis = 0; axis < 3; axis++) {
      const bit = 1 << axis;
      for (let corner = 0; corner < 8; corner++) {
        if (corner & bit) continue;
        const low = cells[c + corner], high = cells[c + corner + bit];
        const forward = AROUND_SIZE * low + 2 * axis, backward = AROUND_SIZE * high + 2 * axis + 1;
        if (out[forward] !== low && out[backward] !== high) continue;
        out[forward] = high;
        out[backward] = low;
      }
    }
  }
  for (let n = 0; n < nodeCount; n++) {
    for (let axis = 0; axis < 3; axis++) {
      const at = AROUND_SIZE * n;
      shares[at + 6 + axis] = out[at + 2 * axis] !== n && out[at + 2 * axis + 1] !== n ? 0.5 : 1;
    }
  }
  return out;
}
