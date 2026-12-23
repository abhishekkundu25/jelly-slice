import type { ToolCollider } from "../core/types.ts";
import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";

/** Search radius for body against body. The search itself is in native/src/search.rs, with the same number. */
const REACH = 0.1;
/** Contacts between two bodies stay valid until they may have moved this far relative to each other. */
const STALE_TRAVEL = 0.06;
/** Distance at which points of two bodies count as close enough to touch before the next search. */
const NEARBY = 0.08;
/** Most pairs of bodies searched per frame. */
const MOST_SEARCHES = 140;

/** Doubles per tool. The solver works in native/src/contacts.rs on records that it shares with this file. */
const TOOL_SIZE = 20;
/** Words per touch: contact point, tool, body and slab face. */
const TOUCH_SIZE = 4;

/** Pairs of bodies, each stored once. */
export type Links = Map<Body, Set<Body>>;

export function link(links: Links, a: Body, b: Body): void {
  const others = links.get(a);
  if (others) others.add(b);
  else links.set(a, new Set([b]));
}

export class Contacts {
  /** Tools that stood in the same place during the last step too. Jelly lands and sleeps on them as on the table. */
  standing: ReadonlySet<ToolCollider> = new Set();

  /** For each two bodies, how far they may have moved relative to each other since they were last searched. */
  travel = new Float64Array(0);

  private touchCount = 0;

  /** For each body, the others whose bounds come close. */
  private readonly near = new Map<Body, Body[]>();
  /** Bodies that touch or nearly do. */
  readonly links: Links = new Map();
  private stamp = 0;

  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  /** Forgets all contacts. Must run after any change of the pool layout. */
  clear(bodyCount = 0): void {
    this.travel = new Float64Array(bodyCount * bodyCount).fill(Infinity);
    this.touchCount = 0;
    this.pool.setCount("joints", 0);
  }

  /**
   * Finds what may touch a tool within the next `span` seconds. `ahead` is the time from now until the
   * tools reach the pose the app gave them.
   */
  detectTools(bodies: readonly Body[], tools: readonly ToolCollider[], span: number, ahead: number): void {
    const { pool } = this;
    this.touchCount = 0;
    pool.reserve("tools", TOOL_SIZE * tools.length);
    const words = pool.wordsOf(pool.tools);
    tools.forEach((tool, i) => {
      const at = TOOL_SIZE * i;
      words[2 * at] = +(tool.type === "slab");
      words[2 * at + 1] = +this.standing.has(tool);
      pool.tools.set([tool.type === "sphere" ? tool.radius : 0, ...tool.center, ...tool.velocity], at + 1);
      if (tool.type === "slab") pool.tools.set([...tool.halfExtents, ...tool.axisX, ...tool.axisY, ...tool.axisZ], at + 8);
    });
    for (const body of bodies) {
      tools.forEach((tool, i) => {
        if (!body.asleep || !this.standing.has(tool)) this.detectTool(body, tool, i, span, ahead);
      });
    }
    pool.setCount("touches", this.touchCount);
  }

  private detectTool(body: Body, tool: ToolCollider, index: number, span: number, ahead: number): void {
    const { center, velocity } = tool;
    if (!finite(center) || !finite(velocity)) return;
    const slack = 0.03 + Math.min(0.3, 1.5 * body.topSpeed * span);
    const speed = Math.hypot(velocity[0], velocity[1], velocity[2]);
    const reach = (tool.type === "sphere" ? tool.radius : Math.hypot(...tool.halfExtents)) + slack + speed * ahead;
    for (let k = 0; k < 3; k++) {
      if (center[k] + reach < body.low[k] || center[k] - reach > body.high[k]) return;
    }
    const first = this.touchCount;
    const last = body.firstContact + body.contacts.length;
    this.pool.reserve("touches", TOUCH_SIZE * (first + body.contacts.length));
    const { contactPoint: p, touches } = this.pool;
    const add = (id: number, face: number) => touches.set([id, index, body.index, face], TOUCH_SIZE * this.touchCount++);
    const sx = center[0] - velocity[0] * ahead, sy = center[1] - velocity[1] * ahead, sz = center[2] - velocity[2] * ahead;
    const dx = velocity[0] * span, dy = velocity[1] * span, dz = velocity[2] * span;
    if (tool.type === "sphere") {
      const limit = (tool.radius + slack) ** 2;
      const along = dx * dx + dy * dy + dz * dz;
      for (let v = body.firstContact; v < last; v++) {
        const x = p[v * 3] - sx, y = p[v * 3 + 1] - sy, z = p[v * 3 + 2] - sz;
        const t = along > 0 ? Math.min(1, Math.max(0, (x * dx + y * dy + z * dz) / along)) : 0;
        if ((x - t * dx) ** 2 + (y - t * dy) ** 2 + (z - t * dz) ** 2 < limit) add(v, 0);
      }
    } else {
      const { axisX: a, axisY: b, axisZ: c, halfExtents: e } = tool;
      const da = dx * a[0] + dy * a[1] + dz * a[2], db = dx * b[0] + dy * b[1] + dz * b[2], dc = dx * c[0] + dy * c[1] + dz * c[2];
      for (let v = body.firstContact; v < last; v++) {
        const x = p[v * 3] - sx, y = p[v * 3 + 1] - sy, z = p[v * 3 + 2] - sz;
        const la = x * a[0] + y * a[1] + z * a[2], lb = x * b[0] + y * b[1] + z * b[2], lc = x * c[0] + y * c[1] + z * c[2];
        if (outside(la, da, e[0] + slack) || outside(lb, db, e[1] + slack) || outside(lc, dc, e[2] + slack)) continue;
        const oa = Math.abs(la) - e[0], ob = Math.abs(lb) - e[1], oc = Math.abs(lc) - e[2];
        const face = oa >= ob && oa >= oc ? (la > 0 ? 1 : 0) : ob >= oc ? (lb > 0 ? 3 : 2) : lc > 0 ? 5 : 4;
        add(v, face);
      }
    }
    if (this.touchCount > first && body.asleep) body.wake();
  }

  /** Finds what may touch between bodies within the next `span` seconds. */
  detectPairs(bodies: readonly Body[], span: number): void {
    const { near, travel } = this;
    const count = bodies.length;
    const kept: Links = new Map();
    const stale: number[] = [];
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        const a = bodies[i], b = bodies[j];
        const pair = i * count + j;
        travel[pair] += a.asleep && b.asleep ? Infinity : relativeSpeed(a, b) * span;
        if (a.asleep && b.asleep) continue;
        if (travel[pair] < STALE_TRAVEL) link(kept, a, b);
        else if (boxesMeet(a, b, reachOf(a, b, span))) stale.push(pair);
      }
    }
    // In a big collapse the pairs that moved the least wait for the next frame.
    if (stale.length > MOST_SEARCHES) {
      stale.sort((p, q) => (travel[p] === travel[q] ? 0 : travel[q] - travel[p]));
      for (const pair of stale.splice(MOST_SEARCHES)) link(kept, bodies[Math.floor(pair / count)], bodies[pair % count]);
    }
    this.keepJoints(bodies, (a, b) => kept.get(a)?.has(b) || kept.get(b)?.has(a) || false);
    near.clear();
    for (const pair of stale) {
      const a = bodies[Math.floor(pair / count)], b = bodies[pair % count];
      travel[pair] = 0;
      near.set(a, [...(near.get(a) ?? []), b]);
      near.set(b, [...(near.get(b) ?? []), a]);
    }
    if (near.size > 0) this.searchPairs(bodies, span);
    this.updateLinks(bodies);
  }

  /**
   * Searches again, within a frame, between bodies so fast that they could cross the whole search
   * radius in the `frame` seconds until the next `detectPairs`. Without this they fall through each other.
   */
  detectFastPairs(bodies: readonly Body[], span: number, frame: number): void {
    const { near } = this;
    near.clear();
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], b = bodies[j];
        if (relativeSpeed(a, b) * frame < REACH || !boxesMeet(a, b, reachOf(a, b, span))) continue;
        near.set(a, [...(near.get(a) ?? []), b]);
        near.set(b, [...(near.get(b) ?? []), a]);
      }
    }
    if (near.size === 0) return;
    this.keepJoints(bodies, (a, b) => !near.get(a)?.includes(b));
    this.searchPairs(bodies, span);
    this.updateLinks(bodies);
  }

  private updateLinks(bodies: readonly Body[]): void {
    this.links.clear();
    const count = this.pool.kernel.list_links();
    const { links } = this.pool;
    for (let i = 0; i < 2 * count; i += 2) link(this.links, bodies[links[i]], bodies[links[i + 1]]);
  }

  /** Finds the contacts between bodies that are `near`. */
  private searchPairs(bodies: readonly Body[], span: number): void {
    const { pool } = this;
    const numbers = pool.near, words = pool.wordsOf(numbers);
    let at = 0;
    for (const [body, others] of this.near) {
      words[4 * at + 2] = body.index;
      words[4 * at + 3] = others.length;
      at++;
      for (const other of others) {
        numbers[2 * at] = reachOf(body, other, span);
        words[4 * at + 2] = other.index;
        at++;
      }
    }
    pool.setCount("near", at);
    pool.send(bodies);
    pool.kernel.search_pairs(++this.stamp);
  }

  /** Drops the contacts whose bodies fail the test. */
  private keepJoints(bodies: readonly Body[], keep: (a: Body, b: Body) => boolean): void {
    if (this.pool.getCount("joints") === 0) return;
    bodies.forEach((a, i) => bodies.forEach((b, j) => (this.pool.keep[i * bodies.length + j] = +keep(a, b))));
    this.pool.kernel.keep_joints();
  }
}

function outside(from: number, travel: number, limit: number): boolean {
  return Math.min(from, from - travel) > limit || Math.max(from, from - travel) < -limit;
}

export function boxesMeet(a: Body, b: Body, margin: number): boolean {
  for (let k = 0; k < 3; k++) if (a.low[k] > b.high[k] + margin || b.low[k] > a.high[k] + margin) return false;
  return true;
}

function reachOf(a: Body, b: Body, span: number): number {
  return Math.min(REACH, NEARBY + relativeSpeed(a, b) * span);
}

/** Bound on the speed of any part of one body relative to any part of the other. */
function relativeSpeed(a: Body, b: Body): number {
  const x = a.drift[0] - b.drift[0], y = a.drift[1] - b.drift[1], z = a.drift[2] - b.drift[2];
  return Math.sqrt(x * x + y * y + z * z) + a.spread + b.spread;
}

function finite(v: ArrayLike<number>): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}
