import { SurfaceKind } from "../../src/core/types.ts";
import type { BodyShape, DeformedSurface } from "../../src/core/types.ts";

const REST_TOLERANCE = 0.035;
const CELL = REST_TOLERANCE * 2;
const OPEN = 1;
/** Faces further apart than this in the world are open, whatever their rest positions. */
const REACH = 0.12;

interface Face {
  shape: BodyShape;
  surface: DeformedSurface;
  /** Vertices on cut or torn faces. */
  vertices: number[];
  cells: Map<number, number[]>;
  partner: (Face | null)[];
  partnerVertex: Int32Array;
  partnerRestDistance: Float32Array;
  gap: Float32Array;
  /** Whether `gap` has changed since the last update. */
  stale: boolean;
}

const cellKey = (x: number, y: number, z: number) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

/**
 * Finds the vertices that faced each other before a cut and measures how far apart they are now.
 * The shaders drop faces whose gap is closed, so two joined pieces look like one.
 */
export class Seams {
  private readonly faces = new Map<number, Face>();

  /** Returns the per-vertex gap array, kept up to date by `update`. */
  add(id: number, shape: BodyShape, surface: DeformedSurface): Float32Array {
    const { kind, rest } = shape.surface;
    const gap = new Float32Array(kind.length).fill(OPEN);
    const vertices: number[] = [];
    const cells = new Map<number, number[]>();
    for (let v = 0; v < kind.length; v++) {
      if (kind[v] === SurfaceKind.Skin) continue;
      const key = cellKey(
        Math.floor(rest[3 * v]! / CELL), Math.floor(rest[3 * v + 1]! / CELL), Math.floor(rest[3 * v + 2]! / CELL));
      const cell = cells.get(key);
      if (cell) cell.push(vertices.length);
      else cells.set(key, [vertices.length]);
      vertices.push(v);
    }
    const face: Face = {
      shape, surface, vertices, cells, gap,
      partner: new Array<Face | null>(vertices.length).fill(null),
      partnerVertex: new Int32Array(vertices.length),
      partnerRestDistance: new Float32Array(vertices.length),
      stale: false,
    };
    if (vertices.length > 0) {
      const box = worldBox(face);
      for (const other of this.faces.values()) {
        const otherBox = worldBox(other);
        if (box.some((low, i) => i < 3 && (low > otherBox[i + 3]! + REACH || otherBox[i]! > box[i + 3]! + REACH))) continue;
        match(face, other, otherBox);
        match(other, face, box);
      }
      this.faces.set(id, face);
    }
    return gap;
  }

  remove(id: number): void {
    const gone = this.faces.get(id);
    if (!gone) return;
    this.faces.delete(id);
    for (const face of this.faces.values()) {
      for (let i = 0; i < face.partner.length; i++) {
        if (face.partner[i] !== gone) continue;
        face.partner[i] = null;
        face.gap[face.vertices[i]!] = OPEN;
        face.stale = true;
      }
    }
  }

  /** Measures the gaps again. Returns the bodies for which any of them has changed. */
  update(): number[] {
    const changed: number[] = [];
    for (const [id, face] of this.faces) {
      const { vertices, partner, partnerVertex, partnerRestDistance, gap } = face;
      const { position, normal } = face.surface;
      for (let i = 0; i < vertices.length; i++) {
        const other = partner[i];
        if (!other) continue;
        const v = 3 * vertices[i]!;
        const w = 3 * partnerVertex[i]!;
        const q = other.surface.position;
        const dx = q[w]! - position[v]!;
        const dy = q[w + 1]! - position[v + 1]!;
        const dz = q[w + 2]! - position[v + 2]!;
        const across = Math.abs(dx * normal[v]! + dy * normal[v + 1]! + dz * normal[v + 2]!);
        const total = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const now = Math.fround(Math.min(OPEN, Math.max(across, total - 1.4 * partnerRestDistance[i]!)));
        if (now === gap[vertices[i]!]) continue;
        gap[vertices[i]!] = now;
        face.stale = true;
      }
      if (face.stale) changed.push(id);
      face.stale = false;
    }
    return changed;
  }
}

/** Lowest and highest corner of the cut and torn faces. */
function worldBox({ vertices, surface: { position } }: Face): number[] {
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const v of vertices) {
    for (let axis = 0; axis < 3; axis++) {
      const at = position[3 * v + axis]!;
      if (at < box[axis]!) box[axis] = at;
      if (at > box[axis + 3]!) box[axis + 3] = at;
    }
  }
  return box;
}

function match(face: Face, other: Face, otherBox: readonly number[]): void {
  const { rest, restNormal } = face.shape.surface;
  const { rest: otherRest, restNormal: otherNormal } = other.shape.surface;
  const p = face.surface.position;
  const q = other.surface.position;
  for (let i = 0; i < face.vertices.length; i++) {
    const v = 3 * face.vertices[i]!;
    const px = p[v]!, py = p[v + 1]!, pz = p[v + 2]!;
    if (px < otherBox[0]! - REACH || px > otherBox[3]! + REACH || py < otherBox[1]! - REACH || py > otherBox[4]! + REACH || pz < otherBox[2]! - REACH || pz > otherBox[5]! + REACH) continue;
    const x = rest[v]!, y = rest[v + 1]!, z = rest[v + 2]!;
    const cx = Math.round(x / CELL), cy = Math.round(y / CELL), cz = Math.round(z / CELL);
    let best = Infinity;
    if (face.partner[i]) {
      const w = 3 * face.partnerVertex[i]!;
      const known = face.partner[i]!.surface.position;
      best = face.partnerRestDistance[i]! + length(known[w]! - p[v]!, known[w + 1]! - p[v + 1]!, known[w + 2]! - p[v + 2]!);
    }
    for (let corner = 0; corner < 8; corner++) {
      const cell = other.cells.get(cellKey(cx - (corner & 1), cy - ((corner >> 1) & 1), cz - (corner >> 2)));
      if (!cell) continue;
      for (const j of cell) {
        const w = 3 * other.vertices[j]!;
        const facing = restNormal[v]! * otherNormal[w]! + restNormal[v + 1]! * otherNormal[w + 1]! + restNormal[v + 2]! * otherNormal[w + 2]!;
        if (facing > -0.5) continue;
        const restDistance = length(otherRest[w]! - x, otherRest[w + 1]! - y, otherRest[w + 2]! - z);
        if (restDistance > REST_TOLERANCE) continue;
        const score = restDistance + length(q[w]! - p[v]!, q[w + 1]! - p[v + 1]!, q[w + 2]! - p[v + 2]!);
        if (score >= best) continue;
        best = score;
        face.partner[i] = other;
        face.partnerVertex[i] = other.vertices[j]!;
        face.partnerRestDistance[i] = restDistance;
      }
    }
  }
}

/** Math.hypot is several times slower, and this runs for every pair of nearby vertices. */
function length(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}
