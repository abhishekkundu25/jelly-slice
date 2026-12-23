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

  constructor() {
    this.mesh = new THREE.Mesh(emptyGeometry(0, 0));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Later members are drawn later. */
  add(id: number, member: Member): void {
    this.remove(id);
    this.places.set(id, { member, vertex: -1, index: -1, moved: true, gapChanged: true });
  }

  remove(id: number): void {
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
    this.arrange();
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

    const { rest, code } = geometry.attributes as Record<string, THREE.BufferAttribute>;
    let vertex = 0, index = 0;
    for (const place of this.places.values()) {
      const { member } = place;
      if (place.vertex !== vertex || place.index !== index) {
        Object.assign(place, { vertex, index, moved: true, gapChanged: true });
        write(rest!, member.rest, 3 * vertex);
        write(code!, member.code, vertex);
        const all = geometry.index!.array;
        for (let i = 0; i < member.indices.length; i++) all[index + i] = member.indices[i]! + vertex;
        geometry.index!.addUpdateRange(index, member.indices.length);
        geometry.index!.needsUpdate = true;
      }
      vertex += member.code.length;
      index += member.indices.length;
    }
  }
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
