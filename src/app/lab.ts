import * as THREE from "three";
import type { Audio } from "../audio";
import type { BodyShape, BodyState, CutPlane, DeformedSurface, MouldId, TearEvent, Vec3 } from "../core/types";
import { createFilled, createMould, cutBody, deformSurface } from "../geometry";
import { createPhysics, SUBSTEP } from "../physics";
import { poseOf, sidesOf, type Side } from "../liquid";
import { RemoteLiquids } from "../liquid/remote";
import { LIQUIDS, type Flavour } from "../render";
import type { Stage } from "./stage";
import { openLine, Partner } from "../worker/partner";
import { Beat } from "./beat";
import { pourOnce } from "./pour";
import { Timeline } from "./timeline";
import type { View } from "./view";

export interface Piece {
  readonly state: BodyState;
  readonly surface: DeformedSurface;
  /** Which whole jelly it came from. */
  readonly jelly: number;
  flavour: Flavour;
  /** The liquid in the pocket that it is part of. It can have run out. */
  readonly filling: Flavour | null;
  /** Whether that whole jelly had liquid inside. */
  readonly clear: boolean;
  /** Of the whole jelly. */
  readonly mould: MouldId;
  /** Volume relative to that whole jelly. */
  readonly size: number;
  /** The cuts that made it of that mould, or null for what a machine has made. */
  readonly sides: readonly Side[] | null;
}

type Traits = Omit<Piece, "state" | "surface">;

/** Welds within a growing sphere let go, so a tear runs through the jelly instead of appearing at once. */
interface TearFront {
  readonly point: THREE.Vector3;
  radius: number;
}

const MAX_PIECES = 36;
const MAX_JELLIES = 3;
const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel"];
const TEAR_SPEED = 9;
const TEAR_REACH = 2.6;

export const vec3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];

function allocateSurface(state: BodyState): DeformedSurface {
  const length = state.shape.surface.rest.length;
  return { position: new Float32Array(length), normal: new Float32Array(length) };
}

function mean(packed: Float32Array): THREE.Vector3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < packed.length; i += 3) {
    x += packed[i]!;
    y += packed[i + 1]!;
    z += packed[i + 2]!;
  }
  return new THREE.Vector3(x, y, z).divideScalar(packed.length / 3);
}

/** Moves the visible surface of jelly without touching its physics. Returns whether it changed anything. */
export type Warp = (surface: DeformedSurface) => boolean;

/** Owns the jelly: keeps physics, visible surfaces and sound events in step. */
export class Lab {
  readonly physics = createPhysics();
  /** Works ahead on another thread, where there is one. */
  readonly partner: Partner;
  readonly pieces = new Map<number, Piece>();
  /** No cut makes more pieces than this. */
  maxPieces = MAX_PIECES;
  /** Set by a gadget that bends jelly, like a black hole. */
  warp: Warp | null = null;
  /** Grows with every reset, so that a gadget can drop what it was busy with. */
  resets = 0;
  /** The liquid inside new jellies, or null for solid ones. */
  private liquid: Flavour | null = null;
  readonly liquids = new RemoteLiquids(LIQUIDS.map(({ id }) => id));
  private readonly timeline = new Timeline();
  /** The moment on show while time runs backwards, else null. */
  private moment: number | null = null;
  private readonly fronts: TearFront[] = [];
  /** Tears of the last step, whose cuts the partner is working on. */
  private torn: { readonly tear: TearEvent; readonly plane: CutPlane }[] = [];
  private readonly beat = new Beat();
  /** Seconds of the last step. */
  private lately = 0;
  /** Substeps of it. */
  private lastCount = 0;
  private jellies = 0;
  /** The state of the liquid when it was last recorded. */
  private recorded = 0;

  constructor(private readonly stage: Stage, private readonly audio: Audio, private readonly view: View, line = openLine()) {
    this.partner = new Partner(this.physics, line);
    stage.setLiquids(this.liquids);
    this.liquids.onGush = (at, strength) => audio.gush(strength, view.pan(at));
    this.partner.prepareMoulds(MOULDS);
    this.partner.supply(audio.larder);
    if (!this.partner.makeLoops(audio.setLoops)) audio.setLoops();
    this.partner.onImpacts = (impacts, steps) => {
      for (const { bodyId, against, speed } of impacts) {
        const piece = this.pieces.get(bodyId);
        if (piece && against !== "tool") this.audio.expectImpact(steps * this.lately, speed, piece.size);
      }
    };
  }

  /** The first cut, contact and raycast are slow until the engine has compiled them. The mould should be one that is needed anyway. */
  warmUp(mould: MouldId): void {
    const state = this.physics.addBody(createMould(mould), [0, 0.2, 0]);
    for (let i = 0; i < 20; i++) this.physics.step(1 / 60);
    this.physics.raycast([0, 3, 0], [0, -1, 0]);
    for (const roughness of [0, 0.05]) {
      const result = cutBody(state, { origin: [0, 0.5, 0], normal: [1, 0, 0], roughness, seed: 1 });
      if (!result || roughness === 0) continue;
      this.physics.splitBody(state.id, result, false);
      for (let i = 0; i < 20; i++) this.physics.step(1 / 60);
    }
    this.settle();
  }

  /** So is the first liquid that runs out. */
  warmUpPour(mould: MouldId): void {
    pourOnce(this.physics, this.stage, mould);
    this.stage.setLiquids(this.liquids);
    this.settle();
  }

  private settle(): void {
    this.physics.clear();
    this.physics.drainImpacts();
    this.physics.drainTears();
  }

  /** Fills all jellies that come from now on. */
  fill(liquid: Flavour | null): void {
    this.liquid = liquid;
  }

  /** Starts over with one jelly, `height` above the table. */
  reset(mould: MouldId, flavour: Flavour, height = 0.55): void {
    this.resets++;
    this.moment = null;
    this.timeline.clear();
    for (const id of [...this.pieces.keys()]) this.stage.removeBody(id);
    this.pieces.clear();
    this.physics.clear();
    this.liquids.clear();
    this.fronts.length = 0;
    this.torn = [];
    this.stage.clearDebris();
    this.jellies = 0;
    this.spawn(mould, flavour, [0, height, 0]);
  }

  drop(mould: MouldId, flavour: Flavour): void {
    this.resume();
    const kept = new Set([...this.pieces.values()].map((p) => p.jelly));
    if (kept.size >= MAX_JELLIES) this.discard(Math.min(...kept));
    while (this.pieces.size >= this.maxPieces) this.discard(Math.min(...[...this.pieces.values()].map((p) => p.jelly)));
    let top = 0;
    for (const { surface } of this.pieces.values()) {
      const p = surface.position;
      for (let i = 0; i < p.length; i += 3) if (p[i]! ** 2 + p[i + 2]! ** 2 < 1.4) top = Math.max(top, p[i + 1]!);
    }
    const nudge = () => (Math.random() - 0.5) * 0.3;
    this.spawn(mould, flavour, [nudge(), top + 0.9, nudge()]);
  }

  private spawn(mould: MouldId, flavour: Flavour, offset: Vec3): void {
    const { liquid } = this;
    const state = this.physics.addBody(liquid ? createFilled(mould) : createMould(mould), offset);
    if (liquid) this.liquids.fill(state, mould, liquid.id);
    this.show(state, { jelly: this.jellies++, flavour, filling: liquid, clear: liquid !== null, mould, size: 1, sides: [] });
  }

  private discard(jelly: number): void {
    for (const [id, piece] of [...this.pieces]) if (piece.jelly === jelly) this.remove(id);
  }

  /** Takes a piece out of the world, with the liquid in it. Rewinding brings it back. */
  remove(id: number): void {
    this.liquids.remove(id);
    this.physics.removeBody(id);
    this.stage.removeBody(id);
    this.pieces.delete(id);
  }

  /** Takes a piece out of physics but keeps it in view. The caller moves its nodes from now on and removes it. */
  detach(id: number): void {
    this.physics.removeBody(id);
  }

  /** Adds a loose piece, like what a machine makes of the jelly it was fed. Returns null when there are too many. */
  add(shape: BodyShape, from: Pick<Piece, "jelly" | "flavour" | "clear" | "mould" | "size">, offset: Vec3, velocity: Vec3): Piece | null {
    if (this.pieces.size >= this.maxPieces) return null;
    const { jelly, flavour, clear, mould, size } = from;
    return this.show(this.physics.addBody(shape, offset, velocity), { jelly, flavour, filling: null, clear, mould, size, sides: null });
  }

  private show(state: BodyState, traits: Traits): Piece {
    const { jelly, flavour, filling, clear, mould, size, sides } = traits;
    const piece: Piece = { state, surface: allocateSurface(state), jelly, flavour, filling, clear, mould, size, sides };
    deformSurface(state.shape, state.position, piece.surface);
    this.stage.addBody(state.id, state.shape, piece.surface, piece);
    this.pieces.set(state.id, piece);
    return piece;
  }

  /** Changes the flavour of the newest jelly, with all its pieces. */
  recolour(flavour: Flavour): void {
    for (const [id, piece] of this.pieces) {
      if (piece.jelly !== this.jellies - 1) continue;
      piece.flavour = flavour;
      this.stage.removeBody(id);
      this.stage.addBody(id, piece.state.shape, piece.surface, piece);
    }
  }

  /** Throws a share of the liquid in a piece out of it. Force 1 is a gentle blow. */
  burst(id: number, share: number, force: number): void {
    this.liquids.burst(id, share, force);
  }

  /** Replaces a piece by the parts on both sides of the plane. Returns [] when there is nothing to cut. */
  cut(id: number, plane: CutPlane, welded: boolean): Piece[] {
    const source = this.pieces.get(id);
    if (!source || this.pieces.size >= this.maxPieces) return [];
    const result = this.partner.cut(source.state, plane);
    if (!result) return [];
    const { shape } = source.state, whole = poseOf(source.state);
    const states = this.physics.splitBody(id, result, welded);
    this.partner.hasSplit(welded);
    const sides = sidesOf(whole, plane, states.map(poseOf));
    this.liquids.split(id, whole, states, sides);
    this.stage.removeBody(id);
    this.pieces.delete(id);
    return states.map((state, i) =>
      this.show(state, {
        jelly: source.jelly,
        flavour: source.flavour,
        filling: this.liquids.has(state.id) ? source.filling : null,
        clear: source.clear,
        mould: source.mould,
        size: (source.size * state.shape.volume) / shape.volume,
        sides: source.sides && [...source.sides, sides[i]!],
      }),
    );
  }

  /** Says that `cut` may come before the next step, so that it can be worked out already. */
  expectCut(id: number, plane: CutPlane): void {
    const piece = this.pieces.get(id);
    if (piece && this.pieces.size < this.maxPieces) this.partner.expectCut(piece.state, plane);
  }

  /** Adds one velocity to a whole piece. */
  push(id: number, velocity: THREE.Vector3): void {
    const v = this.pieces.get(id)?.state.velocity;
    if (!v) return;
    for (let i = 0; i < v.length; i += 3) {
      v[i]! += velocity.x;
      v[i + 1]! += velocity.y;
      v[i + 2]! += velocity.z;
    }
  }

  centre(id: number): THREE.Vector3 {
    return mean(this.pieces.get(id)!.state.position);
  }

  velocity(id: number): THREE.Vector3 {
    return mean(this.pieces.get(id)!.state.velocity);
  }

  /** Where the jelly is on the table, weighted by piece size. */
  get middle(): THREE.Vector3 {
    const sum = new THREE.Vector3();
    let total = 0;
    for (const [id, { size }] of this.pieces) {
      sum.addScaledVector(this.centre(id), size);
      total += size;
    }
    return total > 0 ? sum.divideScalar(total) : sum;
  }

  hit(ray: THREE.Ray) {
    return this.physics.raycast(vec3(ray.origin), vec3(ray.direction));
  }

  /**
   * Runs at the start of a frame, before anything else touches the jelly. Tears of the last step are cut here. That is
   * the same as right after that step, because both sides of a tear stay together until the next one.
   */
  begin(): void {
    const { torn } = this;
    this.torn = [];
    for (const { tear, plane } of torn) {
      if (this.cut(tear.bodyId, plane, true).length > 0) this.fronts.push({ point: new THREE.Vector3(...tear.point), radius: 0.1 });
    }
    if (torn.length > 0) this.spreadTears(this.lately);
  }

  /** Only a pinching hand may tear. A blade or a spatula strains jelly just as far, but carries it. */
  step(dt: number, canTear: boolean): void {
    if (this.moment !== null) return;
    if (this.torn.length > 0) this.begin();
    const count = this.beat.next(dt);
    this.physics.step(count * SUBSTEP);
    this.lately = dt;
    this.runTears(dt, canTear);
    for (const impact of this.physics.drainImpacts()) {
      const piece = this.pieces.get(impact.bodyId);
      if (!piece || impact.against === "tool") continue;
      const point = new THREE.Vector3(...impact.point);
      this.audio.impact(impact.speed, piece.size, this.view.pan(point));
      if (impact.speed > 5) this.view.jolt(0.012 * piece.size);
    }
    this.liquids.step(dt, this.pieces.values(), this.physics.gravity);
    const { version } = this.liquids;
    this.timeline.record(this.pieces, this.physics.weldCount > 0, dt, version !== this.recorded, () => this.liquids.save());
    this.recorded = version;
    for (const piece of this.pieces.values()) if (this.warp || piece.state.velocity.some((v) => v !== 0)) this.refresh(piece);
    this.lastCount = count;
  }

  /** Runs when everybody has said what comes before the next step, so that the partner can start on it. */
  prepare(): void {
    this.partner.prepare(this.lastCount);
    this.lastCount = 0;
    this.liquids.flush(this.pieces.values(), this.warp !== null);
  }

  private refresh({ state, surface }: Piece): void {
    const skin = this.partner.skinOf(state);
    if (skin) {
      surface.position.set(skin.position);
      surface.normal.set(skin.normal);
    } else deformSurface(state.shape, state.position, surface);
    this.warp?.(surface);
    this.stage.updateBody(state.id);
  }

  get rewinding(): boolean {
    return this.moment !== null;
  }

  /** How much can be rewound, 0 to 1, where 1 is a lot. */
  get past(): number {
    return Math.min(1, (this.moment ?? this.timeline.end) / 240);
  }

  /**
   * Shows the jelly `seconds` earlier than now, or later when negative. Physics stands still until `resume`.
   * Returns the seconds actually moved, which are fewer at either end of the memory.
   */
  rewind(seconds: number): number {
    if (this.moment === null) {
      this.moment = this.timeline.end;
      this.physics.clear();
      this.fronts.length = 0;
      this.torn = [];
    }
    const before = this.moment;
    this.moment = Math.min(this.timeline.end, Math.max(0, before - seconds * 30));
    this.present(this.moment);
    this.stage.rewindDebris((before - this.moment) / 30);
    return (before - this.moment) / 30;
  }

  /** Lets time run on from the moment on show. What came after it never happened. */
  resume(): void {
    if (this.moment === null) return;
    this.present(this.timeline.cutOff(this.moment));
    this.moment = null;
    this.physics.restore([...this.pieces.values()].map((piece) => piece.state));
  }

  private present(time: number): void {
    const then = new Map(this.timeline.show(time).map((piece) => [piece.state.id, piece]));
    for (const id of [...this.pieces.keys()]) {
      if (then.has(id)) continue;
      this.stage.removeBody(id);
      this.pieces.delete(id);
    }
    for (const [id, piece] of then) {
      if (!this.pieces.has(id)) {
        deformSurface(piece.state.shape, piece.state.position, piece.surface);
        this.stage.addBody(id, piece.state.shape, piece.surface, piece);
        this.pieces.set(id, piece);
      }
      this.refresh(piece);
    }
    const liquid = this.timeline.liquidAt(time);
    if (liquid) this.liquids.load(liquid, [...this.pieces.values()].map((piece) => piece.state));
  }

  private runTears(dt: number, canTear: boolean): void {
    for (const tear of this.physics.drainTears()) {
      if (!canTear || this.pieces.size >= this.maxPieces) continue;
      const piece = this.pieces.get(tear.bodyId);
      if (!piece) continue;
      const plane = { origin: tear.point, normal: tear.direction, roughness: 0.07, seed: Math.floor(Math.random() * 1e6) };
      this.expectCut(tear.bodyId, plane);
      this.torn.push({ tear, plane });
      this.audio.tear(piece.size, this.view.pan(new THREE.Vector3(...tear.point)));
      this.stage.splash(tear.point, [0, 1, 0], 0.35 * Math.sqrt(piece.size), piece.flavour);
    }
    if (this.torn.length === 0) this.spreadTears(dt);
  }

  private spreadTears(dt: number): void {
    for (const front of this.fronts) {
      front.radius += TEAR_SPEED * dt;
      const { x, y, z } = front.point;
      this.physics.releaseWelds((a, b, c) => (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2 < front.radius ** 2);
    }
    for (let i = this.fronts.length - 1; i >= 0; i--) if (this.fronts[i]!.radius > TEAR_REACH) this.fronts.splice(i, 1);
  }

  /** How much the jelly is jiggling, 0 to 1. */
  get energy(): number {
    let sum = 0;
    let count = 0;
    for (const { state } of this.pieces.values()) {
      for (const v of state.velocity) sum += v * v;
      count += state.velocity.length / 3;
    }
    return Math.min(1, Math.sqrt(sum / Math.max(1, count)) / 5);
  }
}
