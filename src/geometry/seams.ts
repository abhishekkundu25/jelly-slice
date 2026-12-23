import { SurfaceKind } from "../core/types.ts";
import type { BodyShape, DeformedSurface } from "../core/types.ts";
import { instantiate } from "../wasm/heap.ts";

/** The functions of native/src/seams.rs. Faces go by number. */
interface Kernel {
  readonly memory: WebAssembly.Memory;
  readonly __heap_base: WebAssembly.Global;
  face_bytes(vertexCount: number, count: number): number;
  place_face(face: number, address: number): void;
  make_face(face: number, vertexCount: number, count: number, rest: number, normal: number, kind: number): void;
  measure_face(face: number): void;
  match_bytes(count: number): number;
  match_faces(a: number, b: number, memory: number): void;
  forget_face(face: number, gone: number): void;
  measure_gaps(face: number): number;
}

const OPEN = 1;
const PAGE = 65536;
/** The same number is in native/src/seams.rs. The app never has more than a few dozen bodies. */
const MOST_FACES = 1024;
/** Bytes of a block before the positions. */
const HEAD = 128;
/** Bytes that gone faces may leave unused before the others move together. */
const MOST_WASTE = 8 * 2 ** 20;

/** The cut and torn faces of one body. */
interface Face {
  readonly number: number;
  /** Vertices on cut and torn faces. */
  readonly count: number;
  readonly surface: DeformedSurface;
  readonly gap: Float32Array;
  readonly bytes: number;
  address: number;
}

/**
 * Finds the vertices that faced each other before a cut and measures how far apart they are now.
 * The shaders drop faces whose gap is closed, so two joined pieces look like one.
 */
export class Seams {
  /** In the order of their addresses, because blocks are handed out one after another. */
  private readonly faces = new Map<number, Face>();
  /** Faces that have not been matched with the others yet. */
  private readonly fresh = new Set<Face>();
  private readonly kernel = instantiate() as unknown as Kernel;
  private top = this.kernel.__heap_base.value as number;

  /** Returns the per-vertex gap array, kept up to date by `update`. */
  add(id: number, shape: BodyShape, surface: DeformedSurface): Float32Array {
    this.remove(id);
    const { kind, rest, restNormal } = shape.surface;
    const gap = new Float32Array(kind.length).fill(OPEN);
    let count = 0;
    for (const k of kind) count += +(k !== SurfaceKind.Skin);
    const number = this.freeNumber();
    if (count === 0 || number === undefined) return gap;

    const { kernel } = this;
    this.tidy();
    const bytes = 64 * Math.ceil(kernel.face_bytes(kind.length, count) / 64);
    const face: Face = { number, count, surface, gap, bytes, address: 64 * Math.ceil(this.top / 64) };
    this.top = face.address + bytes;
    // Only `make_face` needs these, so the next block may go over them.
    const lists = this.top;
    this.makeRoom(lists + 25 * kind.length);
    new Float32Array(kernel.memory.buffer, lists).set(rest);
    new Float32Array(kernel.memory.buffer, lists + 12 * kind.length).set(restNormal);
    new Uint8Array(kernel.memory.buffer, lists + 24 * kind.length).set(kind);
    kernel.place_face(number, face.address);
    kernel.make_face(number, kind.length, count, lists, lists + 12 * kind.length, lists + 24 * kind.length);
    this.sendPositions(face);
    this.fresh.add(face);
    this.faces.set(id, face);
    return gap;
  }

  remove(id: number): void {
    const gone = this.faces.get(id);
    if (!gone) return;
    this.faces.delete(id);
    this.fresh.delete(gone);
    for (const face of this.faces.values()) this.kernel.forget_face(face.number, gone.number);
  }

  /** Measures the gaps again. Returns the bodies for which any of them has changed. */
  update(): number[] {
    const { kernel } = this;
    const changed: number[] = [];
    this.matchFresh();
    for (const face of this.faces.values()) {
      const { position, normal } = face.surface;
      this.sendPositions(face);
      new Float32Array(kernel.memory.buffer, face.address + HEAD + position.byteLength, normal.length).set(normal);
    }
    for (const [id, { number, gap }] of this.faces) {
      const at = kernel.measure_gaps(number);
      if (at === 0) continue;
      gap.set(new Float32Array(kernel.memory.buffer, at, gap.length));
      changed.push(id);
    }
    return changed;
  }

  /**
   * Finds what the new faces face. A face counts as being where it was when it was added or last measured. So those
   * that a stroke cuts one after another are matched once, and those that it has cut again are not matched at all.
   */
  private matchFresh(): void {
    const { kernel, fresh } = this;
    if (fresh.size === 0) return;
    const all = [...this.faces.values()];
    this.makeRoom(this.top + kernel.match_bytes(Math.max(...all.map((face) => face.count))));
    for (const { number } of all) kernel.measure_face(number);
    all.forEach((face, i) => {
      if (!fresh.has(face)) return;
      for (let k = 0; k < i; k++) kernel.match_faces(face.number, all[k]!.number, this.top);
    });
    fresh.clear();
  }

  private sendPositions({ address, surface: { position } }: Face): void {
    new Float32Array(this.kernel.memory.buffer, address + HEAD, position.length).set(position);
  }

  private freeNumber(): number | undefined {
    const taken = new Set([...this.faces.values()].map((face) => face.number));
    for (let number = 0; number < MOST_FACES; number++) if (!taken.has(number)) return number;
    return undefined;
  }

  private makeRoom(end: number): void {
    const { memory } = this.kernel;
    const missing = end - memory.buffer.byteLength;
    if (missing > 0) memory.grow(Math.ceil((missing + end / 2) / PAGE));
  }

  /** Moves the blocks together when too much between them is unused. */
  private tidy(): void {
    const { kernel, faces } = this;
    const start = 64 * Math.ceil((kernel.__heap_base.value as number) / 64);
    const used = [...faces.values()].reduce((sum, face) => sum + face.bytes, 0);
    if (this.top - start - used < MOST_WASTE) return;
    const all = new Uint8Array(kernel.memory.buffer);
    this.top = start;
    for (const face of faces.values()) {
      all.copyWithin(this.top, face.address, face.address + face.bytes);
      face.address = this.top;
      kernel.place_face(face.number, face.address);
      this.top += face.bytes;
    }
  }
}
