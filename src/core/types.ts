/**
 * Contracts shared by geometry, physics, render and the app.
 *
 * World units: 1 unit = 5 cm. Y is up. The table top is the plane y = 0.
 * All vectors in typed arrays are packed xyz. Every array is indexed as noted.
 */

export type Vec3 = readonly [number, number, number];

/** 0 = the original moulded skin, 1 = a face exposed by a knife, 2 = a face exposed by a tear. */
export const SurfaceKind = { Skin: 0, Cut: 1, Torn: 2 } as const;

/** Fine closed triangle mesh in rest space. Vertices are split where Skin meets Cut or Torn. */
export interface SurfaceMesh {
  /** 3 * vertexCount */
  readonly rest: Float32Array;
  /** 3 * vertexCount, unit length, outward */
  readonly restNormal: Float32Array;
  /** vertexCount, values from SurfaceKind */
  readonly kind: Uint8Array;
  /** 3 * triangleCount, counter-clockwise seen from outside */
  readonly indices: Uint32Array;
  /** Typical length of an edge. Absent for that of `createMould`. */
  readonly spacing?: number;
}

/**
 * Coarse regular lattice of cubic cells that encloses the surface. Physics simulates its nodes.
 * After cuts, two cells may occupy the same rest cube without sharing nodes.
 */
export interface Lattice {
  /** Edge length of a rest cell. */
  readonly cellSize: number;
  /** 3 * nodeCount */
  readonly nodeRest: Float32Array;
  /**
   * 8 * cellCount node indices. Corner c has offset (c & 1, (c >> 1) & 1, (c >> 2) & 1).
   */
  readonly cells: Uint32Array;
  /** cellCount, fraction of the cell volume that holds jelly, in (0, 1]. */
  readonly fill: Float32Array;
  /** cellCount, share of the jelly in the cell that is liquid. Absent when none is. */
  readonly liquid?: Float32Array;
}

/** Trilinear binding of surface vertices to lattice cells. */
export interface Embedding {
  /** vertexCount */
  readonly cell: Uint32Array;
  /** 3 * vertexCount, local coordinates in [0, 1] (slightly outside is allowed). */
  readonly uvw: Float32Array;
}

/** Everything that defines one connected piece of jelly at rest. Immutable. */
export interface BodyShape {
  readonly surface: SurfaceMesh;
  readonly lattice: Lattice;
  readonly embedding: Embedding;
  /** Rest volume of the enclosed surface, in cubic units. */
  readonly volume: number;
}

/** A cut surface: a plane in WORLD space, optionally roughened for tears. */
export interface CutPlane {
  readonly origin: Vec3;
  /** Unit normal. */
  readonly normal: Vec3;
  /** 0 = clean knife cut. Above 0 = amplitude in world units of smooth noise that displaces the plane. */
  readonly roughness: number;
  readonly seed: number;
}

export interface CutPiece {
  readonly shape: BodyShape;
  /** For each new node, the node index in the source body it was copied from. */
  readonly sourceNode: Uint32Array;
  /** Which side of the plane this piece is on: +1 or -1. */
  readonly side: 1 | -1;
}

/** Joins the two copies of one source node that a cut separated. */
export interface WeldPair {
  readonly pieceA: number;
  readonly nodeA: number;
  readonly pieceB: number;
  readonly nodeB: number;
}

export interface CutResult {
  /** At least two pieces, each a single connected component, or one that takes the place of the body. */
  readonly pieces: readonly CutPiece[];
  readonly welds: readonly WeldPair[];
}

export type MouldId = "pudding" | "cube" | "ring" | "heart" | "star" | "dome" | "bear" | "bunny" | "duck" | "octopus" | "wedge" | "wheel" | "burr"
  | "roll" | "cat" | "planet" | "avocado" | "egg" | "medusa" | "cake";

/** Dynamic state of one body. Arrays are owned and mutated by physics. */
export interface BodyState {
  readonly id: number;
  readonly shape: BodyShape;
  /** How many times larger it is than its shape. Absent for 1. */
  readonly size?: number;
  /** 3 * nodeCount, world space */
  readonly position: Float32Array;
  /** 3 * nodeCount */
  readonly velocity: Float32Array;
}

/** Buffers the app fills through geometry's `deformSurface` and hands to render. */
export interface DeformedSurface {
  /** 3 * vertexCount, world space */
  readonly position: Float32Array;
  /** 3 * vertexCount, unit length, world space */
  readonly normal: Float32Array;
}
