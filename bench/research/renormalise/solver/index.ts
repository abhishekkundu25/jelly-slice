import type {
  BodyShape, BodyState, CutResult, ImpactEvent, Material, Physics, SurfaceHit, TearEvent, ToolCollider, Vec3,
} from "../../../../src/core/types.ts";
import { Against, Body } from "./body.ts";
import { cellTable } from "./cells.ts";
import { boxesMeet, Contacts } from "./contacts.ts";
import { lawOf, REFERENCE_RATE, type Law, type Rule } from "./couplings.ts";
import { carryOver } from "./handover.ts";
import { relax, solveCells } from "./elasticity.ts";
import { Grabs } from "./grabs.ts";
import { clamp, DEFAULT_GRAVITY, DEFAULT_MATERIAL, stiffnessOf, type Stiffness } from "../../../reference/physics/material.ts";
import { Pool } from "../../../reference/physics/pool.ts";
import { raycast } from "../../../reference/physics/raycast.ts";
import { updateContactPoints, updateGradients } from "../../../reference/physics/surface.ts";
import { findTear, tearAtNeck, TEAR_COOLDOWN, updateStretch } from "../../../reference/physics/tearing.ts";
import { Welds } from "../../../reference/physics/welds.ts";

export { DEFAULT_GRAVITY, DEFAULT_MATERIAL } from "../../../reference/physics/material.ts";

const MAX_STEP = 1 / 30;
/** Contacts are searched again after this many seconds, or twice as many when nothing moves fast. */
const SPAN = 1 / 120;
const SLOW = 6;
const MAX_SPEED = 45;

/**
 * A body whose visible surface stays within this distance for this long counts as resting. The distance
 * grows with every second without real motion, so that nothing trembles in a contact forever.
 */
const STILL_DISTANCE = 0.004;
const STILL_GROWTH = 0.004;
const SLEEP_AFTER = 0.4;
const CALM_SPEED = 0.8;

/** Pieces beyond this distance from the centre of the table are pushed back. */
const EDGE = 6.2;
const EDGE_PULL = 160;

/** The fastest parts of a body move about this much faster, relative to its mean, than the average part. */
const SPREAD = 1.5;

/** Share of a landing's speed that nearby resting jelly feels through the table. */
const THUMP = 0.06;

/** `rule` turns the material into the constants of a body, given the width of its cells and the step. */
export function createPhysics(rate = REFERENCE_RATE, rule: Rule = lawOf): World {
  return new World(rate, rule);
}

export class World implements Physics {
  readonly bodies = new Map<number, Body>();
  /** The same bodies in pool order. */
  private list: Body[] = [];
  readonly material: Material = { ...DEFAULT_MATERIAL };
  gravity = DEFAULT_GRAVITY;
  tools: readonly ToolCollider[] = [];

  private lastTools: readonly ToolCollider[] = [];

  private readonly pool = new Pool();
  private readonly contacts = new Contacts(this.pool);
  private readonly welds = new Welds();
  private readonly grabs = new Grabs();
  private readonly stiffness: Stiffness = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };
  /** The constants for each width of cells in the world. */
  private readonly laws = new Map<number, Law>();
  private readonly tables = new WeakMap<Body, { law: Law; cells: Float64Array }>();
  /** Bodies that are not in the pool yet. */
  private readonly fresh = new Set<Body>();
  private stale = false;
  private tears: TearEvent[] = [];
  private nextId = 1;
  private leftover = 0;
  private lastSettings = "";
  private lastLaw = "";
  /** Pairs that touch or are welded, from the latest contact search. */
  private links: [Body, Body][] = [];

  /** Substeps per second. */
  rate: number;
  readonly rule: Rule;

  constructor(rate: number, rule: Rule) {
    this.rate = rate;
    this.rule = rule;
  }

  private get dt(): number {
    return 1 / this.rate;
  }

  get weldCount(): number {
    return this.welds.count;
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
  }

  clear(): void {
    this.bodies.clear();
    this.welds.clear();
    this.grabs.clear();
    this.tears = [];
    this.contacts.impacts.length = 0;
    this.fresh.clear();
    this.stale = true;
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
    const copiesOf = (node: number) => copies[node];
    this.welds.carryOver(source, copiesOf);
    this.grabs.carryOver(source, copiesOf);
    if (welded) this.welds.addCut(pieces, result);
    return pieces;
  }

  /**
   * Goes on with the same jelly on other cells. Body, skin, contact points and motion stay, and only the lattice
   * changes. The state object is a new one. Not for a body that is held or welded.
   */
  exchange(id: number, shape: BodyShape): BodyState | null {
    this.layOut();
    this.takePushes();
    const old = this.bodies.get(id);
    if (!old || old.held || old.welded || old.shape === shape) return null;
    const { pool } = this;
    const next = new Body(id, shape), moved = carryOver(pool, old, next);
    if (!moved) return null;
    next.sinceTouch.set(old.sinceTouch);
    next.startGrip.set(pool.tableGrip.subarray(old.firstContact, old.firstContact + old.contacts.length));
    next.stillPosition.set(old.stillPosition);
    const { sinceImpact, tearCooldown, seal, slick, asleep, quietTime, calmTime, topSpeed, spread } = old;
    Object.assign(next, { sinceImpact, tearCooldown, seal, slick, asleep, quietTime, calmTime, topSpeed, spread });
    next.drift.set(old.drift);
    // Laying out the pool forgets where the feet stick and what they bear. That would show as a twitch.
    const feet = this.list.map((body) => {
      const from = body.firstContact, to = from + body.contacts.length;
      return [body === old ? next : body, pool.tableLoad.slice(from, to), pool.tableAnchor.slice(2 * from, 2 * to)] as const;
    });
    this.bodies.set(id, next);
    this.fresh.add(next);
    this.stale = true;
    this.layOut();
    pool.creep.set(moved.creep, 6 * next.firstCell);
    for (const [body, load, anchor] of feet) {
      pool.tableLoad.set(load, body.firstContact);
      pool.tableAnchor.set(anchor, 2 * body.firstContact);
    }
    return next;
  }

  /** Changes the number of substeps per second. */
  setRate(rate: number): void {
    // The push on a contact is a length per substep, which grows with the square of the step.
    const { tableLoad } = this.pool, scale = (this.rate / rate) ** 2;
    for (let i = 0; i < tableLoad.length; i++) tableLoad[i] *= scale;
    this.rate = rate;
    this.lastLaw = "";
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
    const count = Math.floor(this.leftover / this.dt + 1e-6);
    this.leftover = Math.max(0, this.leftover - count * this.dt);
    if (count === 0) return;
    this.layOut();
    this.takePushes();

    const settings = `${this.gravity} ${this.material.firmness} ${this.material.damping}`;
    if (settings !== this.lastSettings) for (const body of this.list) body.wake();
    this.lastSettings = settings;
    this.findStanding();
    this.contacts.sticky = this.gravity > 0;
    stiffnessOf(this.material, this.stiffness);
    if (settings !== this.lastLaw) this.laws.clear();
    this.lastLaw = settings;
    const heard = this.contacts.impacts.length;

    const spans = Math.max(1, Math.round(SPAN * this.rate));
    const span = this.list.every((body) => body.topSpeed < SLOW) ? 2 * spans : spans;
    for (let done = 0; done < count; done += span) {
      const batch = Math.min(span, count - done);
      if (done > 0) {
        this.updateMotion(batch * this.dt);
        this.contacts.detectFastPairs(this.list, batch * this.dt, count * this.dt);
      } else {
        // The contact points are still those from the end of the last step, but the app may have pushed something.
        for (const body of this.list) if (!body.asleep) this.limitMotion(body, batch * this.dt);
        this.contacts.detectPairs(this.list, count * this.dt);
      }
      this.contacts.detect(this.list, this.tools, batch * this.dt, (count - done) * this.dt);
      this.wakeTouched();
      for (let i = 0; i < batch; i++) this.substep((count - done - i) * this.dt);
    }
    this.finish(count * this.dt, heard);
  }

  drainTears(): TearEvent[] {
    return this.tears.splice(0);
  }

  drainImpacts(): ImpactEvent[] {
    return this.contacts.impacts.splice(0);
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
      if (pushed) this.wakeAround(body);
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

  private substep(remaining: number): void {
    const { pool, stiffness } = this;
    const { x, prev, v, invMass } = pool;
    const { dt } = this;
    const fall = clamp(this.gravity, -1000, 1000, 0) * dt;
    for (const body of this.list) {
      if (body.asleep) continue;
      for (let i = body.firstNode; i < body.firstNode + body.nodeCount; i++) {
        const o = i * 3;
        prev[o] = x[o];
        prev[o + 1] = x[o + 1];
        prev[o + 2] = x[o + 2];
        if (invMass[i] === 0) continue;
        x[o] += v[o] * dt;
        x[o + 1] += (v[o + 1] - fall) * dt;
        x[o + 2] += v[o + 2] * dt;
      }
    }
    this.grabs.solve(pool, dt, remaining, stiffness.shear, this.gravity);
    for (const body of this.list) {
      if (body.asleep) continue;
      const law = this.lawFor(body.shape.lattice.cellSize);
      let table = this.tables.get(body);
      if (table?.law !== law) this.tables.set(body, (table = { law, cells: cellTable(body, law) }));
      solveCells(pool, table.cells, body.firstCell, body.firstCell + body.cellCount, body.shape.lattice.cellSize, law, dt);
    }
    this.welds.solve(pool);
    this.contacts.solve(dt, remaining - dt);
    this.welds.solve(pool);
    for (const body of this.list) {
      if (body.asleep) continue;
      for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o++) v[o] = (x[o] - prev[o]) / dt;
    }
  }

  private lawFor(cellSize: number): Law {
    let law = this.laws.get(cellSize);
    if (!law) this.laws.set(cellSize, (law = this.rule(this.stiffness, cellSize, 1 / this.rate)));
    return law;
  }

  /** Refreshes what contact search needs, and applies the limits on speed and place. */
  private updateMotion(span: number): void {
    const { pool } = this;
    for (const body of this.list) {
      if (body.asleep) continue;
      this.limitMotion(body, span);
      updateGradients(pool, body);
      updateContactPoints(pool, body);
    }
  }

  private limitMotion(body: Body, span: number): void {
    const { x, v } = this.pool;
    let top = 0;
    for (let o = 3 * body.firstNode; o < 3 * (body.firstNode + body.nodeCount); o += 3) {
      const radius = Math.hypot(x[o], x[o + 2]);
      if (radius > EDGE) {
        const nx = x[o] / radius, nz = x[o + 2] / radius;
        const outward = Math.max(0, v[o] * nx + v[o + 2] * nz);
        const push = EDGE_PULL * (radius - EDGE) * span + outward * Math.min(1, 12 * span);
        v[o] -= push * nx;
        v[o + 2] -= push * nz;
      }
      let square = v[o] * v[o] + v[o + 1] * v[o + 1] + v[o + 2] * v[o + 2];
      if (!Number.isFinite(square + x[o] + x[o + 1] + x[o + 2])) {
        this.rescue(body);
        return;
      }
      if (square > MAX_SPEED * MAX_SPEED) {
        const s = MAX_SPEED / Math.sqrt(square);
        v[o] *= s;
        v[o + 1] *= s;
        v[o + 2] *= s;
        square = MAX_SPEED * MAX_SPEED;
      }
      if (square > top) top = square;
    }
    body.topSpeed = Math.sqrt(top);
    measureDrift(this.pool, body);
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
    this.updateMotion(SPAN);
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
      const first = 3 * body.firstNode;
      body.position.set(pool.x.subarray(first, first + 3 * body.nodeCount));
      this.publishVelocity(body);
    }
    // A half-cut body has a notch, where real jelly gives way well before an intact one would.
    const weldLimit = 1 + 0.6 * (limit - 1);
    if (this.welds.count > 0) this.breakWelds((a, b) => Math.max(pool.nodeStretch[a], pool.nodeStretch[b]) > weldLimit);
    for (const impact of this.contacts.impacts.slice(heard)) if (impact.against === "table") this.thump(impact);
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
    }
  }

  private breakWelds(breaks: (nodeA: number, nodeB: number) => boolean): number {
    const broken = this.welds.release(breaks, (a, b) => {
      if (a.asleep) a.wake();
      if (b.asleep) b.wake();
    });
    if (broken > 0) this.welds.rebuild(this.pool, this.list);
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
    for (const body of this.list) {
      updateGradients(pool, body);
      updateContactPoints(pool, body);
    }
    // A cut happens in a deformed body, whose slow strain is unknown per piece. Settled is the best guess.
    for (const piece of fresh) relax(pool, piece.firstCell, piece.firstCell + piece.cellCount);
    fresh.clear();
  }
}

function measureDrift({ v }: Pool, body: Body): void {
  const { drift, firstNode, nodeCount } = body;
  const first = 3 * firstNode, end = first + 3 * nodeCount;
  drift.fill(0);
  for (let o = first; o < end; o++) drift[(o - first) % 3] += v[o] / nodeCount;
  let sum = 0;
  for (let o = first; o < end; o++) sum += (v[o] - drift[(o - first) % 3]) ** 2;
  body.spread = SPREAD * Math.sqrt(sum / nodeCount);
}
