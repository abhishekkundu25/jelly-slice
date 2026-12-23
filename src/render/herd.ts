import * as THREE from "three";
import { jellyGeometry } from "./jellyGeometry";

/** The buffers of one jelly. Those of the herd are copies. */
interface Member {
  position: Float32Array;
  normal: Float32Array;
  rest: Float32Array;
  code: Float32Array;
  gap: Float32Array;
  indices: Uint32Array;
}

interface Place {
  member: Member;
  /** Its first vertex and its first index in the herd. */
  vertex: number;
  index: number;
  moved: boolean;
  gapChanged: boolean;
}

/** Buffers are made this much larger than needed, so that a few cuts fit without new ones. */
const SPARE = 1.5;

/**
 * All jellies in one mesh. A frame draws the jelly a dozen times, and each draw call and each buffer costs the page
 * time, whatever its size.
 */
export class Herd {
  readonly mesh: THREE.Mesh;
  private readonly places = new Map<number, Place>();
  /** Places of members that have gone, whose triangles have still to be taken out. Only used when `steady`. */
  private gone: Place[] = [];

  /**
   * With `steady` numbers of vertices and indices, there is room for so many from the start, and every member stays in its
   * place while others come and go, so that a cut sends only what is new. Then the order is not that in which they came.
   */
  constructor(private readonly steady: { readonly vertices: number; readonly indices: number } | null = null) {
    this.mesh = new THREE.Mesh(emptyGeometry(steady?.vertices ?? 0, steady?.indices ?? 0));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Later members are drawn later. */
  add(id: number, member: Member): void {
    this.remove(id);
    this.places.set(id, { member, vertex: -1, index: -1, moved: true, gapChanged: true });
  }

  remove(id: number): void {
    const place = this.places.get(id);
    if (place && this.steady && place.vertex >= 0) this.gone.push(place);
    this.places.delete(id);
  }

  /** The place or the normals of its vertices have changed. */
  move(id: number): void {
    this.places.get(id)!.moved = true;
  }

  changeGap(id: number): void {
    this.places.get(id)!.gapChanged = true;
  }

  /** Copies what has changed. Call it before the mesh is drawn. */
  update(): void {
    if (!this.steady || !this.settle()) this.arrange();
    const { position, normal, gap } = this.mesh.geometry.attributes as Record<string, THREE.BufferAttribute>;
    for (const place of this.places.values()) {
      const { member, vertex } = place;
      if (place.moved) {
        write(position!, member.position, 3 * vertex);
        write(normal!, member.normal, 3 * vertex);
      }
      if (place.gapChanged) write(gap!, member.gap, vertex);
      place.moved = place.gapChanged = false;
    }
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }

  /** Gives new members the first gaps that are large enough. Returns whether there were any. */
  private settle(): boolean {
    const { geometry } = this.mesh, index = geometry.index!, all = index.array;
    for (const { index: at, member: { indices: { length } } } of this.gone) {
      all.fill(0, at, at + length);
      index.addUpdateRange(at, length);
      index.needsUpdate = true;
    }
    this.gone = [];
    const news = [...this.places.values()].filter(({ vertex }) => vertex < 0);
    if (news.length > 0) {
      const settled = [...this.places.values()].filter(({ vertex }) => vertex >= 0);
      for (const place of news) {
        const { member } = place;
        const vertex = gapFor(member.code.length, settled.map((one) => [one.vertex, one.member.code.length]), geometry.attributes.code!.count);
        const at = gapFor(member.indices.length, settled.map((one) => [one.index, one.member.indices.length]), index.count);
        if (vertex < 0 || at < 0) return false;
        this.put(place, vertex, at);
        settled.push(place);
      }
    }
    let end = 0;
    for (const { index: at, member: { indices: { length } } } of this.places.values()) end = Math.max(end, at + length);
    geometry.setDrawRange(0, end);
    this.mesh.visible = end > 0;
    return true;
  }

  /** Writes what never changes of a member into its place. */
  private put(place: Place, vertex: number, index: number): void {
    const { member } = place, { geometry } = this.mesh, { rest, code } = geometry.attributes as Record<string, THREE.BufferAttribute>;
    Object.assign(place, { vertex, index, moved: true, gapChanged: true });
    write(rest!, member.rest, 3 * vertex);
    write(code!, member.code, vertex);
    const all = geometry.index!.array;
    for (let i = 0; i < member.indices.length; i++) all[index + i] = member.indices[i]! + vertex;
    geometry.index!.addUpdateRange(index, member.indices.length);
    geometry.index!.needsUpdate = true;
  }

  /** Closes the gaps of members that have gone, and gives the new ones a place at the end. */
  private arrange(): void {
    let vertices = 0, indices = 0;
    for (const { member } of this.places.values()) vertices += member.code.length, indices += member.indices.length;
    let { geometry } = this.mesh;
    if (vertices > geometry.attributes.code!.count || indices > geometry.index!.count) {
      geometry.dispose();
      geometry = this.mesh.geometry = emptyGeometry(Math.ceil(vertices * SPARE), Math.ceil(indices * SPARE));
      for (const place of this.places.values()) place.vertex = -1;
    }
    geometry.setDrawRange(0, indices);
    this.mesh.visible = indices > 0;

    let vertex = 0, index = 0;
    for (const place of this.places.values()) {
      const { member } = place;
      if (place.vertex !== vertex || place.index !== index) this.put(place, vertex, index);
      vertex += member.code.length;
      index += member.indices.length;
    }
  }
}

/** The first place for so many between those that are taken, given as begin and length, or -1. */
function gapFor(length: number, taken: [number, number][], most: number): number {
  let at = 0;
  for (const [begin, long] of taken.sort((a, b) => a[0] - b[0])) {
    if (begin - at >= length) return at;
    at = begin + long;
  }
  return most - at >= length ? at : -1;
}

function emptyGeometry(vertices: number, indices: number): THREE.BufferGeometry {
  const floats = (size: number) => new Float32Array(size * vertices);
  return jellyGeometry(floats(3), floats(3), floats(3), floats(1), floats(1), new Uint32Array(indices));
}

function write(attribute: THREE.BufferAttribute, from: Float32Array, at: number): void {
  attribute.array.set(from, at);
  attribute.addUpdateRange(at, from.length);
  attribute.needsUpdate = true;
}
