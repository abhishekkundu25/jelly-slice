import type {
  BodyShape, BodyState, CutResult, ImpactEvent, Material, Physics, SurfaceHit, TearEvent, ToolCollider, Vec3,
} from "../core/types.ts";
import { Against, Body } from "./body.ts";
import { boxesMeet, Contacts } from "./contacts.ts";
import { relax } from "./elasticity.ts";
import { Grabs } from "./grabs.ts";
import { clamp, DEFAULT_GRAVITY, DEFAULT_MATERIAL, stiffnessOf, type Stiffness } from "./material.ts";
import { loadMoment, saveMoment, type Foreseen, type Moment } from "./moment.ts";
import { Pool } from "./pool.ts";
import { raycast } from "./raycast.ts";
import { findTear, tearAtNeck, TEAR_COOLDOWN, updateStretch } from "./tearing.ts";
import { Welds } from "./welds.ts";

export { DEFAULT_GRAVITY, DEFAULT_MATERIAL } from "./material.ts";
export type { Foreseen, Moment } from "./moment.ts";

/** Seconds per substep. The solver only ever takes whole ones. */
export const SUBSTEP = 1 / 720;
const MAX_STEP = 1 / 30;
/** Contacts are searched again after this many substeps, or twice as many when nothing moves fast. */
const SPAN = 6;
const SLOW = 6;
/** Also the limit in native/src/surface.rs, which holds during the simulation. */
const MAX_SPEED = 45;

/**
 * A body whose visible surface stays within this distance for this long counts as resting. The distance
 * grows with every second without real motion, so that nothing trembles in a contact forever.
 */
const STILL_DISTANCE = 0.004;
const STILL_GROWTH = 0.004;
const SLEEP_AFTER = 0.4;
const CALM_SPEED = 0.8;

/** Where native/src/surface.rs starts to push pieces back to the table. */
const EDGE = 6.2;

/** Share of a landing's speed that nearby resting jelly feels through the table. */
const THUMP = 0.06;

const AGAINST_NAMES = ["table", "jelly", "tool"] as const;

/** Physics whose state can go to another thread and back. */
export interface Movable extends Physics {
  /** Changes whenever anything but time changes the jelly: a grab, a cut, a push, a new body, another material. */
  readonly revision: number;
  /** Whether nothing touches the jelly now, so that its future is known. */
  readonly untouched: boolean;
  /** Whether all of it is asleep. */
  readonly resting: boolean;
  /** Asked before each step of `count` substeps of untouched jelly for the state after it. Null when it is not known. */
  foresee: ((count: number) => Foreseen | null) | null;
  /** The state now. `used` is the memory of a moment that nobody needs any more. */
  save(used?: ArrayBuffer): Moment;
  /** Takes the place of a world that has saved itself, with the same bodies, gravity and material. */
  follow(bodies: readonly { readonly id: number; readonly shape: BodyShape }[], moment: Moment): void;
}

export function createPhysics(): Movable {
  return new World();
}

class World implements Movable {
  readonly bodies = new Map<number, Body>();
  /** The same bodies in pool order. */
  private list: Body[] = [];
  readonly material: Material = { ...DEFAULT_MATERIAL };
  gravity = DEFAULT_GRAVITY;
  tools: readonly ToolCollider[] = [];

  private lastTools: readonly ToolCollider[] = [];

  private readonly impacts: ImpactEvent[] = [];
  private readonly pool = new Pool({
    impact: (body, against, speed, x, y, z) => {
      this.impacts.push({ bodyId: this.list[body].id, point: [x, y, z], speed, against: AGAINST_NAMES[against] });
    },
  });
  private readonly kernel = this.pool.kernel;
  private readonly contacts = new Contacts(this.pool);
  private readonly welds = new Welds();
  private readonly grabs = new Grabs();
  private readonly stiffness: Stiffness = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };
  /** Bodies that are not in the pool yet. */
  private readonly fresh = new Set<Body>();
  private stale = false;
  private tears: TearEvent[] = [];
  private nextId = 1;
  private leftover = 0;
  revision = 0;
  foresee: Movable["foresee"] = null;
  private lastSettings = "";
  /** Pairs that touch or are welded, from the latest contact search. */
  private links: [Body, Body][] = [];

  get weldCount(): number {
    return this.welds.count;
  }

  get untouched(): boolean {
    return this.welds.count === 0 && !this.grabs.any && this.tools.length === 0 && this.lastTools.length === 0;
  }

  get resting(): boolean {
    for (const body of this.bodies.values()) if (!body.asleep) return false;
    return true;
  }

  save(used?: ArrayBuffer): Moment {
    this.layOut();
    this.takePushes();
    return saveMoment(this.pool, this.list, this.contacts.travel, this.nextId, used);
  }

  follow(bodies: readonly { readonly id: number; readonly shape: BodyShape }[], moment: Moment): void {
    if (this.stale || bodies.length !== this.list.length || bodies.some(({ id }, i) => this.list[i].id !== id)) {
      this.clear();
      for (const { id, shape } of bodies) {
        const body = new Body(id, shape);
        this.bodies.set(id, body);
        this.fresh.add(body);
      }
      this.layOut();
    }
    loadMoment(moment, this.pool, this.list, this.contacts.travel);
    this.list.forEach((body) => this.publish(body));
    if (this.settings !== this.lastSettings) this.pool.unpack();
    this.lastSettings = this.settings;
    this.nextId = moment.nextId;
    this.impacts.length = 0;
    this.leftover = 0;
  }

  private get settings(): string {
    return `${this.gravity} ${this.material.firmness} ${this.material.damping}`;
  }

  addBody(shape: BodyShape, offset: Vec3, velocity: Vec3 = [0, 0, 0]): BodyState {
    const body = new Body(this.nextId++, shape);
    const { nodeRest } = shape.lattice;
    for (let i = 0; i < nodeRest.length; i++) {
      body.position[i] = nodeRest[i] + clamp(offset[i % 3], -50, 50, 0);
      body.velocity[i] = clamp(velocity[i % 3], -MAX_SPEED, MAX_SPEED, 0);
    }
    this.bodies.set(body.id, body);
    this.fresh.add(body);
    this.stale = true;
    this.revision++;
    return body;
  }

  removeBody(id: number): void {
    const body = this.bodies.get(id);
    if (!body) return;
    this.layOut();
    this.wakeAround(body);
    this.bodies.delete(id);
    this.welds.removeBody(body);
    this.grabs.removeBody(body);
    this.stale = true;
    this.revision++;
  }

  clear(): void {
    this.bodies.clear();
    this.welds.clear();
    this.grabs.clear();
    this.tears = [];
    this.impacts.length = 0;
    this.fresh.clear();
    this.stale = true;
    this.revision++;
  }

  restore(bodies: readonly BodyState[]): void {
    this.clear();
    for (const body of bodies) {
      if (!(body instanceof Body)) continue;
      body.revive();
      this.bodies.set(body.id, body);
      this.fresh.add(body);
    }
  }

  splitBody(id: number, result: CutResult, welded: boolean): BodyState[] {
    const source = this.bodies.get(id);
    if (!source) return [];
    if (this.fresh.has(source)) this.layOut();
    this.wakeAround(source);
    const { x, v } = this.pool;
    const first = 3 * source.firstNode;
    const copies: [Body, number][][] = Array.from({ length: source.nodeCount }, () => []);
    // A tear leaves the film under the jelly alone, while a knife that passes lets water in.
    const nodeGrip = source.held ? this.gripPerNode(source) : null;
    const pieces = result.pieces.map(({ shape, sourceNode }) => {
      const piece = new Body(this.nextId++, shape);
      piece.sinceTouch.set(source.sinceTouch);
      piece.sinceImpact = source.sinceImpact;
      piece.tearCooldown = TEAR_COOLDOWN;
      for (let i = 0; i < piece.nodeCount; i++) {
        const from = first + 3 * sourceNode[i];
        for (let k = 0; k < 3; k++) {
          piece.position[3 * i + k] = x[from + k];
          piece.velocity[3 * i + k] = v[from + k];
        }
        copies[sourceNode[i]].push([piece, i]);
      }
      if (nodeGrip) {
        const { cells } = shape.lattice;
        piece.contacts.forEach((vertex, i) => {
          const c = 8 * shape.embedding.cell[vertex];
          for (let k = 0; k < 8; k++) piece.startGrip[i] = Math.max(piece.startGrip[i], nodeGrip[sourceNode[cells[c + k]]]);
        });
      }
      return piece;
    });
    this.bodies.delete(id);
    for (const piece of pieces) {
      this.bodies.set(piece.id, piece);
      this.fresh.add(piece);
    }
    this.stale = true;
    this.revision++;
    const copiesOf = (node: number) => copies[node];
    this.welds.carryOver(source, copiesOf);
    this.grabs.carryOver(source, copiesOf);
    if (welded) this.welds.addCut(pieces, result);
    return pieces;
  }

  /** The best grip of the contact points around each node. */
  private gripPerNode(body: Body): Float64Array {
    const { tableGrip, contactCell, cells } = this.pool;
    const out = new Float64Array(body.nodeCount);
    for (let i = body.firstContact; i < body.firstContact + body.contacts.length; i++) {
      for (let k = 0; k < 8; k++) {
        const node = cells[8 * contactCell[i] + k] - body.firstNode;
        out[node] = Math.max(out[node], tableGrip[i]);
      }
    }
    return out;
  }

  releaseWelds(predicate: (x: number, y: number, z: number) => boolean): number {
    this.layOut();
    const { x } = this.pool;
    return this.breakWelds((node) => predicate(x[node * 3], x[node * 3 + 1], x[node * 3 + 2]));
  }

  raycast(origin: Vec3, direction: Vec3): SurfaceHit | null {
    this.layOut();
    return raycast(this.pool, this.list, origin, direction);
  }

  grab(bodyId: number, point: Vec3, radius: number): number {
    const body = this.bodies.get(bodyId);
    if (!body || !point.every(Number.isFinite)) return 0;
    this.layOut();
    this.wakeAround(body);
    this.revision++;
    return this.grabs.grab(this.pool, body, point, clamp(radius, 0, 10, 0));
  }

  moveGrab(grabId: number, target: Vec3): void {
    this.grabs.move(grabId, target);
  }

  releaseGrab(grabId: number): void {
    this.grabs.release(grabId);
  }

  impulse(center: Vec3, radius: number, velocity: Vec3): void {
    this.kick(center, radius, (fade, _dx, _dy, _dz, v, o) => {
      v[o] += fade * velocity[0];
      v[o + 1] += fade * velocity[1];
      v[o + 2] += fade * velocity[2];
    });
  }

  blast(center: Vec3, radius: number, speed: number): void {
    this.kick(center, radius, (fade, dx, dy, dz, v, o) => {
      const s = (fade * speed) / Math.max(1e-6, Math.hypot(dx, dy, dz));
      v[o] += s * dx;
      v[o + 1] += s * dy;
      v[o + 2] += s * dz;
    });
  }

  step(dt: number): void {
    if (!(dt > 0)) return;
    this.leftover += Math.min(dt, MAX_STEP);
    const count = Math.floor(this.leftover / SUBSTEP + 1e-6);
    this.leftover = Math.max(0, this.leftover - count * SUBSTEP);
    if (count === 0) return;
    this.layOut();
    this.takePushes();

    const { settings } = this;
    const changed = settings !== this.lastSettings;
    const { untouched } = this;
    if (changed || !untouched) this.revision++;
    const next = this.foresee && untouched ? this.foresee(count) : null;
    if (next) return this.adopt(next);
    if (changed) for (const body of this.list) body.wake();
    this.lastSettings = settings;
    this.findStanding();
    stiffnessOf(this.material, this.stiffness);
    const fall = clamp(this.gravity, -1000, 1000, 0) * SUBSTEP;
    const heard = this.impacts.length;

    const span = this.list.every((body) => body.topSpeed < SLOW) ? 2 * SPAN : SPAN;
    for (let done = 0; done < count; done += span) {
      const batch = Math.min(span, count - done);
      if (done > 0) {
        this.updateMotion(batch * SUBSTEP, false);
        this.contacts.detectFastPairs(this.list, batch * SUBSTEP, count * SUBSTEP);
      } else {
        // The contact points are still those from the end of the last step, but the app may have pushed something.
        this.limitMotion(batch * SUBSTEP);
        this.contacts.detectPairs(this.list, count * SUBSTEP);
      }
      this.pool.send(this.list);
      this.kernel.detect_table(batch * SUBSTEP);
      this.pool.receive(this.list);
      this.contacts.detectTools(this.list, this.tools, batch * SUBSTEP, (count - done) * SUBSTEP);
      this.wakeTouched();
      this.pool.packAwake(this.list, this.stiffness, changed && done === 0, SUBSTEP);
      this.grabs.send(this.pool, SUBSTEP, this.stiffness.shear, this.gravity);
      this.pool.send(this.list);
      this.kernel.substeps(batch, count - done, fall, +(this.gravity > 0), SUBSTEP);
      this.pool.receive(this.list);
      this.grabs.receive(this.pool);
    }
    this.finish(count * SUBSTEP, heard);
  }

  /** Does what a step would do, with a result that is already there. */
  private adopt(next: Foreseen): void {
    const slept = this.list.filter((body) => body.asleep);
    loadMoment(next, this.pool, this.list, this.contacts.travel);
    for (const body of this.list) if (!body.asleep || !slept.includes(body)) this.publish(body);
    this.impacts.push(...next.impacts);
  }

  private publish(body: Body): void {
    const first = 3 * body.firstNode;
    body.position.set(this.pool.x.subarray(first, first + 3 * body.nodeCount));
    this.publishVelocity(body);
  }

  drainTears(): TearEvent[] {
    return this.tears.splice(0);
  }

  drainImpacts(): ImpactEvent[] {
    return this.impacts.splice(0);
  }

  /** The app may write to a body's public velocity. Whatever differs from the last step is taken over. */
  private takePushes(): void {
    const { v } = this.pool;
    for (const body of this.list) {
      const first = 3 * body.firstNode;
      let pushed = false;
      for (let i = 0; i < 3 * body.nodeCount; i++) {
        if (body.velocity[i] === Math.fround(v[first + i]) || !Number.isFinite(body.velocity[i])) continue;
        v[first + i] = body.velocity[i];
        pushed = true;
      }
      if (!pushed) continue;
      this.wakeAround(body);
      this.revision++;
    }
  }

  private findStanding(): void {
    const { contacts } = this;
    const before = contacts.standing;
    contacts.standing = new Set(this.tools.filter((tool) => this.lastTools.includes(tool) && tool.velocity.every((v) => v === 0)));
    this.lastTools = this.tools;
    for (const tool of before) {
      if (contacts.standing.has(tool)) continue;
      for (const body of this.list) body.wake();
      return;
    }
  }

  private publishVelocity(body: Body): void {
    const first = 3 * body.firstNode;
    body.velocity.set(this.pool.v.subarray(first, first + 3 * body.nodeCount));
  }

  /** Refreshes what contact search needs, and applies the limits on speed and place. */
  private updateMotion(span: number, gradients: boolean): void {
    this.limitMotion(span);
    // Only a search between bodies needs the normals, and they need the gradients.
    const normals = this.list.length > 1;
    this.updateSurface(this.list.filter((body) => !body.asleep), gradients || normals, normals);
  }

  /** Refreshes the contact points and bounds of the bodies, and what else is asked for. */
  private updateSurface(bodies: readonly Body[], gradients: boolean, normals: boolean): void {
    this.pool.send(this.list);
    for (const { index } of bodies) {
      if (gradients) this.kernel.update_gradients(index);
      this.kernel.update_contact_points(index, +normals);
    }
    this.pool.receive(this.list);
  }

  private limitMotion(span: number): void {
    this.pool.send(this.list);
    const lost = this.list.filter((body) => !body.asleep && !this.kernel.limit_motion(body.index, span));
    this.pool.receive(this.list);
    for (const body of lost) this.rescue(body);
  }

  /** Last resort: puts the undeformed body back where it was last seen. */
  private rescue(body: Body): void {
    const { x, v } = this.pool;
    const rest = body.shape.lattice.nodeRest;
    const spot = [0, 1, 2].map((k) => clamp((body.low[k] + body.high[k]) / 2, k === 1 ? 0 : -EDGE, EDGE, 0));
    for (let i = 0; i < rest.length; i++) {
      x[3 * body.firstNode + i] = rest[i] + spot[i % 3];
      v[3 * body.firstNode + i] = 0;
    }
    body.topSpeed = 0;
  }

  private finish(elapsed: number, heard: number): void {
    const { pool, material } = this;
    const limit = clamp(material.tearStretch, 1.05, 100, DEFAULT_MATERIAL.tearStretch);
    this.updateMotion(SPAN * SUBSTEP, true);
    for (const body of this.list) {
      for (let k = 0; k < 3; k++) body.sinceTouch[k] += elapsed;
      body.sinceImpact += elapsed;
      body.slick = Math.max(0, body.slick - elapsed);
      if (body.asleep) continue;
      updateStretch(pool, body, elapsed);
      body.tearCooldown = Math.max(0, body.tearCooldown - elapsed);
      // Only a pull tears jelly. Presses and landings stretch it just as far around the edge of the contact.
      if (body.held && body.tearCooldown === 0) {
        const tear = findTear(pool, body, limit);
        if (tear) {
          this.tears.push(tearAtNeck(pool, body, this.grabs.heldNodes(body), tear));
          body.tearCooldown = TEAR_COOLDOWN;
        }
      }
      this.publish(body);
    }
    // A half-cut body has a notch, where real jelly gives way well before an intact one would.
    const weldLimit = 1 + 0.6 * (limit - 1);
    if (this.welds.count > 0) this.breakWelds((a, b) => Math.max(pool.nodeStretch[a], pool.nodeStretch[b]) > weldLimit);
    for (const impact of this.impacts.slice(heard)) if (impact.against === "table") this.thump(impact);
    this.settle(elapsed);
  }

  /** Bodies fall asleep together with everything they touch, once all of it has been quiet for a while. */
  private settle(elapsed: number): void {
    for (const body of this.list) {
      if (body.asleep) continue;
      body.calmTime = body.topSpeed < CALM_SPEED ? body.calmTime + elapsed : 0;
      const still = !body.held && body.sinceTouch[Against.Tool] > 2 * elapsed && !this.hasMoved(body);
      body.quietTime = still ? body.quietTime + elapsed : 0;
      if (!still) body.stillPosition.set(this.contactsOf(body));
    }
    for (const group of this.islands()) {
      if (!group.every((b) => b.asleep || b.quietTime >= SLEEP_AFTER)) continue;
      for (const member of group) {
        if (member.asleep) continue;
        member.asleep = true;
        member.topSpeed = member.spread = 0;
        member.drift.fill(0);
        member.velocity.fill(0);
        this.pool.v.fill(0, 3 * member.firstNode, 3 * (member.firstNode + member.nodeCount));
      }
    }
  }

  /** World positions of the body's contact points. */
  private contactsOf(body: Body): Float64Array {
    return this.pool.contactPoint.subarray(3 * body.firstContact, 3 * (body.firstContact + body.contacts.length));
  }

  private hasMoved(body: Body): boolean {
    const { stillPosition, calmTime } = body;
    const position = this.contactsOf(body);
    const limit = STILL_DISTANCE + STILL_GROWTH * Math.min(4, calmTime);
    for (let i = 0; i < position.length; i++) if (Math.abs(position[i] - stillPosition[i]) > limit) return true;
    return false;
  }

  private wakeTouched(): void {
    const { links } = this;
    links.length = 0;
    for (const [a, others] of this.contacts.links) for (const b of others) links.push([a, b]);
    this.welds.forEachLink((a, b) => links.push([a, b]));
    for (const [a, b] of links) {
      if (a.asleep && b.quietTime === 0) a.wake();
      if (b.asleep && a.quietTime === 0) b.wake();
    }
  }

  /** Sets of bodies that touch each other, directly or through others. */
  private islands(): Body[][] {
    const island = new Map<Body, Body[]>();
    for (const [a, b] of this.links) {
      const one = island.get(a) ?? [a], two = island.get(b) ?? [b];
      if (one === two) continue;
      one.push(...two);
      for (const member of one) island.set(member, one);
    }
    return [...new Set(this.list.map((body) => island.get(body) ?? [body]))];
  }

  /** Wakes the body and its neighbours. Bodies further along are woken by the motion of these. */
  private wakeAround(body: Body): void {
    for (const other of this.list) if (boxesMeet(body, other, 0.1)) other.wake();
  }

  private thump(impact: ImpactEvent): void {
    const { v, x } = this.pool;
    const source = this.bodies.get(impact.bodyId);
    if (!source) return;
    for (const body of this.list) {
      if (body === source || body.low[1] > 0.05) continue;
      const distance = Math.hypot((body.low[0] + body.high[0]) / 2 - impact.point[0], (body.low[2] + body.high[2]) / 2 - impact.point[2]);
      const speed = (THUMP * impact.speed * Math.min(1, source.mass)) / (1 + 0.3 * distance);
      if (speed < 0.1) continue;
      this.wakeAround(body);
      const height = Math.max(0.1, body.high[1]);
      for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o += 3) v[o + 1] += (speed * Math.max(0, x[o + 1])) / height;
      this.publishVelocity(body);
    }
  }

  private kick(
    center: Vec3, radius: number, push: (fade: number, dx: number, dy: number, dz: number, v: Float64Array, o: number) => void,
  ): void {
    if (!center.every(Number.isFinite)) return;
    this.layOut();
    this.takePushes();
    const { x, v } = this.pool;
    for (const body of this.list) {
      const reach = Math.max(radius, 1.2 * body.shape.lattice.cellSize);
      let hit = false;
      for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o += 3) {
        const dx = x[o] - center[0], dy = x[o + 1] - center[1], dz = x[o + 2] - center[2];
        const t = (dx * dx + dy * dy + dz * dz) / (reach * reach);
        if (!(t < 1)) continue;
        push((1 - t) ** 2, dx, dy, dz, v, o);
        hit = true;
      }
      if (!hit) continue;
      this.publishVelocity(body);
      this.wakeAround(body);
      this.revision++;
    }
  }

  private breakWelds(breaks: (nodeA: number, nodeB: number) => boolean): number {
    const broken = this.welds.release(breaks, (a, b) => {
      if (a.asleep) a.wake();
      if (b.asleep) b.wake();
    });
    if (broken === 0) return 0;
    this.welds.rebuild(this.pool, this.list);
    this.revision++;
    return broken;
  }

  /** Brings the pool in line with the bodies. Deferred, so that one stroke through many bodies pays once. */
  private layOut(): void {
    if (!this.stale) return;
    this.stale = false;
    const { pool, fresh } = this;
    this.list = [...this.bodies.values()];
    pool.rebuild(this.list, fresh);
    this.contacts.clear(this.list.length);
    this.links.length = 0;
    this.welds.rebuild(pool, this.list);
    this.updateSurface(this.list, true, true);
    // A cut happens in a deformed body, whose slow strain is unknown per piece. Settled is the best guess.
    for (const piece of fresh) relax(pool, piece.firstCell, piece.firstCell + piece.cellCount);
    fresh.clear();
  }
}
