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

export type MouldId = "pudding" | "cube" | "ring" | "heart" | "star" | "dome" | "bear" | "bunny" | "duck" | "octopus" | "wedge" | "wheel" | "burr";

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

export interface Material {
  /** 0 = very soft, barely set. 1 = firm gummy. */
  firmness: number;
  /** 0 = rings for a long time. 1 = dead. */
  damping: number;
  /** Stretch ratio at which jelly starts to tear, e.g. 1.9. */
  tearStretch: number;
}

export interface SurfaceHit {
  readonly bodyId: number;
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly distance: number;
}

/** Overstretched jelly. The app answers by cutting with a rough plane at this place. */
export interface TearEvent {
  readonly bodyId: number;
  readonly point: Vec3;
  /** Unit direction of greatest stretch, the normal of the tear plane. */
  readonly direction: Vec3;
  readonly stretch: number;
}

export interface ImpactEvent {
  readonly bodyId: number;
  readonly point: Vec3;
  /** Approach speed in units per second. */
  readonly speed: number;
  readonly against: "table" | "jelly" | "tool";
}

/** Rigid tool shapes that push jelly. Kinematic: the app moves them, jelly reacts. */
export type ToolCollider =
  | { readonly type: "sphere"; center: Vec3; velocity: Vec3; radius: number }
  | {
      /** A thin box: the flat of a blade or a spatula. Axes are unit and orthogonal. */
      readonly type: "slab";
      center: Vec3;
      velocity: Vec3;
      axisX: Vec3;
      axisY: Vec3;
      axisZ: Vec3;
      halfExtents: Vec3;
    };

/** Implemented in src/physics/index.ts as `createPhysics(): Physics`. */
export interface Physics {
  readonly bodies: ReadonlyMap<number, BodyState>;
  readonly material: Material;
  /** World units per second squared, downward positive. */
  gravity: number;
  /** Replaced by the app each frame. */
  tools: readonly ToolCollider[];

  addBody(shape: BodyShape, offset: Vec3, velocity?: Vec3): BodyState;
  removeBody(id: number): void;
  clear(): void;
  /**
   * Replaces everything by bodies that were in the world before, resting at the positions now in their
   * `position` arrays. They keep their ids. Welds and grabs are gone.
   */
  restore(bodies: readonly BodyState[]): void;

  /**
   * Replaces a body by the pieces of a cut. Position and velocity come from the source nodes, so
   * nothing moves at the moment of the cut. Existing welds and grabs on the source are carried over.
   * With `welded`, the new pieces start glued by `result.welds`; otherwise they separate at once.
   */
  splitBody(id: number, result: CutResult, welded: boolean): BodyState[];
  /** Breaks welds whose current world position satisfies the predicate. Returns how many broke. */
  releaseWelds(predicate: (x: number, y: number, z: number) => boolean): number;
  readonly weldCount: number;

  /** Nearest hit on the current deformed surfaces. */
  raycast(origin: Vec3, direction: Vec3): SurfaceHit | null;

  /** Holds the jelly within `radius` of the point with a compliant handle. Returns a grab id. */
  grab(bodyId: number, point: Vec3, radius: number): number;
  moveGrab(grabId: number, target: Vec3): void;
  releaseGrab(grabId: number): void;

  /** Adds a velocity that falls off smoothly to zero at `radius`. */
  impulse(center: Vec3, radius: number, velocity: Vec3): void;
  /** Adds a velocity pointing away from the centre, for smashes. */
  blast(center: Vec3, radius: number, speed: number): void;

  /** Advances by dt seconds with a fixed internal substep. Never explodes, whatever the input. */
  step(dt: number): void;
  /** Returns and clears the events since the last call. */
  drainTears(): TearEvent[];
  drainImpacts(): ImpactEvent[];
}
