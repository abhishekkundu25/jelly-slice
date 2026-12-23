import type { BodyShape, BodyState } from "../core/types.ts";
import { derive } from "./derive.ts";

/** The same number is in native/src/body.rs. */
const LARGE = 200;

export const Against = { Table: 0, Jelly: 1, Tool: 2 } as const;

/** One piece of jelly: its public state plus everything derived once from its rest shape. */
export class Body implements BodyState {
  readonly id: number;
  readonly shape: BodyShape;
  readonly position: Float32Array;
  readonly velocity: Float32Array;

  readonly nodeCount: number;
  readonly cellCount: number;
  readonly vertexCount: number;
  readonly mass: number;
  /** Heavy enough to press through a contact, like a whole jelly or half of one. */
  readonly large: boolean;
  readonly nodeMass: Float64Array;
  /** Whether some node belongs to no cell. */
  readonly loose: boolean;
  readonly cellVolume: Float64Array;
  /** Surface vertices used as contact points. The first `sparseContacts` of them are well spread. */
  readonly contacts: Uint32Array;
  readonly sparseContacts: number;
  /** Rest area of the skin around each contact point that faces the same way. */
  readonly contactArea: Float64Array;
  /** The first vertex at the same rest position, which closes the seams between Skin and Cut. */
  readonly seamless: Uint32Array;
  /** Triangles around each seamless vertex: ringTriangles[ringStart[v] .. ringStart[v + 1]). */
  readonly ringStart: Uint32Array;
  readonly ringTriangles: Uint32Array;
  /** Triangles grouped by the cell of their first vertex. */
  readonly cellTriangleStart: Uint32Array;
  readonly cellTriangles: Uint32Array;

  /** Place in the pool, and offsets into its arrays. */
  index = 0;
  firstNode = 0;
  firstCell = 0;
  firstContact = 0;

  readonly low = new Float64Array(3);
  readonly high = new Float64Array(3);
  topSpeed = 0;
  /** Mean velocity, and how much the velocity of any part differs from it at most. */
  readonly drift = new Float64Array(3);
  spread = 0;
  asleep = false;
  quietTime = 0;
  calmTime = 0;
  /** Contact points when `quietTime` was last zero. */
  readonly stillPosition: Float64Array;
  held = false;
  /** Still joined to another piece by the rest of a cut. */
  welded = false;
  /** How well the foot keeps air out of the film under it, 0 to 1. */
  seal = 0;
  /** Seconds for which the foot still glides on the water that a finished cut let in. */
  slick = 0;
  /** How well each contact point stuck to the table before the cut that made this body. */
  readonly startGrip: Float64Array;
  tearCooldown = 0;
  /** Seconds since the body last touched the table, jelly or a tool, indexed by `Against`. */
  readonly sinceTouch = new Float64Array([1, 1, 1]);
  sinceImpact = 1;

  constructor(id: number, shape: BodyShape) {
    this.id = id;
    this.shape = shape;
    const { lattice, embedding } = shape;
    this.nodeCount = lattice.nodeRest.length / 3;
    this.cellCount = lattice.fill.length;
    this.vertexCount = embedding.cell.length;
    this.position = new Float32Array(3 * this.nodeCount);
    this.velocity = new Float32Array(3 * this.nodeCount);

    const derived = derive(shape);
    this.mass = derived.mass;
    this.nodeMass = derived.nodeMass;
    this.loose = this.nodeMass.includes(0);
    this.cellVolume = derived.cellVolume;
    this.seamless = derived.seamless;
    this.ringStart = derived.ringStart;
    this.ringTriangles = derived.ringTriangles;
    this.cellTriangleStart = derived.cellTriangleStart;
    this.cellTriangles = derived.cellTriangles;
    this.contacts = derived.contacts;
    this.sparseContacts = derived.sparseContacts;
    this.contactArea = derived.contactArea;
    this.large = this.cellCount >= LARGE;
    this.startGrip = new Float64Array(this.contacts.length);
    this.stillPosition = new Float64Array(3 * this.contacts.length);
  }

  /** Makes a body that was removed ready to come back at rest. */
  revive(): void {
    this.velocity.fill(0);
    this.drift.fill(0);
    this.startGrip.fill(0);
    this.sinceTouch.fill(1);
    this.topSpeed = this.spread = this.slick = this.seal = this.tearCooldown = 0;
    this.sinceImpact = 1;
    this.held = this.welded = false;
    this.wake();
  }

  wake(): void {
    this.asleep = false;
    this.quietTime = 0;
    this.calmTime = 0;
  }
}
