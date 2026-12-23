import type { ToolCollider } from "../../../src/core/types.ts";
import type { Body } from "./body.ts";
import { cornerWeights, type Pool } from "./pool.ts";
import { pointInCell } from "./surface.ts";

/** Search radius for body against body. A hash cell is twice as wide, so eight cells cover it. */
const REACH = 0.1;
const HASH_CELL = 2 * REACH;
/** Contacts between two bodies stay valid until they may have moved this far relative to each other. */
const STALE_TRAVEL = 0.06;
/** How many other bodies each contact point remembers. */
const SLOTS = 3;
/** Distance at which points of two bodies count as close enough to touch before the next search. */
const NEARBY = 0.08;
/** The last contact of a point is a good start for the next search while its overlap is below this. */
const TRUSTED_OVERLAP = 0.03;
/** Most pairs of bodies searched per frame. */
const MOST_SEARCHES = 140;
const HASH_SIZE = 1 << 14;
/** Two squared distances closer than this belong to the same closest point. */
const SAME_POINT = 1e-9;
/** Most mesh edges walked from the nearest contact point to the nearest vertex. */
const MAX_WALK = 12;

/** The solver works in native/src/contacts.rs on records that it shares with this file. Sizes in doubles. */
const JOINT_SIZE = 28;
/** Offsets of the fields of a joint: in doubles, and from `CELL` on in words. */
const Joint = { Weights: 0, Normal: 16, Anchor: 19, Speed: 22, Inverse: 23, Cell: 50, Body: 52, Slot: 54, Wait: 55 } as const;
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

  /** Contacts between two bodies, stored in `pool.joints`. */
  private jointCount = 0;
  /**
   * Each contact point remembers the last bodies it came close to: the nearest vertex there, or -1.
   * `pool.lastLoad` has the recent push per substep, which sets how much friction the contact can bear.
   */
  private lastBody = new Int32Array(0);
  private lastVertex = new Int32Array(0);
  /** For each two bodies, how far they may have moved relative to each other since they were last searched. */
  private travel = new Float64Array(0);

  private touchCount = 0;

  private readonly hashHead = new Int32Array(HASH_SIZE);
  private hashNext = new Int32Array(4096);
  private hashVertex = new Uint32Array(4096);
  private hashOwner: Body[] = [];
  private hashSpot = new Float64Array(3 * 4096);
  /** For each body, the others whose bounds come close. */
  private readonly near = new Map<Body, Body[]>();
  /** Bodies that touch or nearly do. */
  readonly links: Links = new Map();
  private stamp = 0;
  private readonly triangle = new Float64Array(4);
  private readonly face = new Float64Array(3);
  private readonly a = new Float64Array(3);
  private readonly b = new Float64Array(3);

  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  /** Forgets all contacts. Must run after any change of the pool layout. */
  clear(bodyCount = 0): void {
    this.travel = new Float64Array(bodyCount * bodyCount).fill(Infinity);
    this.jointCount = this.touchCount = 0;
    this.lastBody = new Int32Array(SLOTS * this.pool.contactCell.length);
    this.lastVertex = new Int32Array(this.lastBody.length).fill(-1);
    this.pool.reserve("lastLoad", this.lastBody.length);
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
    if (near.size > 0) this.searchPairs(span);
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
    this.searchPairs(span);
    this.updateLinks(bodies);
  }

  private updateLinks(bodies: readonly Body[]): void {
    this.links.clear();
    const words = this.pool.wordsOf(this.pool.joints);
    for (let i = 0; i < this.jointCount; i++) {
      const at = 2 * JOINT_SIZE * i + Joint.Body;
      link(this.links, bodies[words[at]], bodies[words[at + 1]]);
    }
    this.pool.setCount("joints", this.jointCount);
  }

  /** Finds the contacts between bodies that are `near`. */
  private searchPairs(span: number): void {
    const { near, pool } = this;
    this.stamp++;
    this.hashHead.fill(-1);
    let entries = 0;
    for (const [body, others] of near) {
      const { contactPoint: p } = pool;
      const total = entries + body.sparseContacts;
      this.hashNext = ensure(this.hashNext, total);
      this.hashVertex = ensure(this.hashVertex, total);
      this.hashSpot = ensure(this.hashSpot, 3 * total);
      for (let i = 0; i < body.sparseContacts; i++) {
        const v = 3 * (body.firstContact + i);
        if (!others.some((other) => inBox(other, p[v], p[v + 1], p[v + 2], 1.5 * REACH))) continue;
        const key = hash(Math.floor(p[v] / HASH_CELL), Math.floor(p[v + 1] / HASH_CELL), Math.floor(p[v + 2] / HASH_CELL));
        for (let k = 0; k < 3; k++) this.hashSpot[3 * entries + k] = p[v + k];
        this.hashNext[entries] = this.hashHead[key];
        this.hashVertex[entries] = body.contacts[i];
        this.hashOwner[entries] = body;
        this.hashHead[key] = entries++;
      }
    }
    for (const [body, others] of near) {
      const end = body.firstContact + body.sparseContacts;
      const reaches = others.map((other) => reachOf(body, other, span));
      for (let i = body.firstContact; i < end; i++) {
        const o = i * 3;
        const x = pool.contactPoint[o], y = pool.contactPoint[o + 1], z = pool.contactPoint[o + 2];
        let searched = false;
        for (let k = 0; k < others.length; k++) {
          const other = others[k];
          if (!inBox(other, x, y, z, reaches[k])) continue;
          const slot = this.findSlot(i, other);
          let start = slot < 0 ? -1 : this.lastVertex[slot];
          if (slot >= 0) this.lastVertex[slot] = -1;
          if (start < 0) {
            if (!searched) this.searchNearest(others, x, y, z);
            searched = true;
            if (other.nearestVertex < 0) continue;
            start = this.descend(other, other.nearestVertex, x, y, z);
          }
          this.addJoint(body, other, start, i, slot, x, y, z, reaches[k]);
        }
      }
    }
  }

  /** Where a contact point keeps what it knows about another body, or -1. */
  private findSlot(id: number, other: Body): number {
    for (let slot = SLOTS * id; slot < SLOTS * (id + 1); slot++) if (this.lastBody[slot] === other.id) return slot;
    return -1;
  }

  /** Makes room to remember another body, in place of one that is not close or pushes the least. */
  private takeSlot(id: number, other: Body): number {
    let slot = SLOTS * id;
    let least = Infinity;
    for (let i = slot; i < SLOTS * (id + 1); i++) {
      const worth = this.lastVertex[i] < 0 ? -1 : this.pool.lastLoad[i];
      if (worth >= least) continue;
      least = worth;
      slot = i;
    }
    this.lastBody[slot] = other.id;
    this.pool.lastLoad[slot] = 0;
    return slot;
  }

  /** Drops the contacts whose bodies fail the test. */
  private keepJoints(bodies: readonly Body[], keep: (a: Body, b: Body) => boolean): void {
    const { joints } = this.pool;
    const words = this.pool.wordsOf(joints);
    let kept = 0;
    for (let i = 0; i < this.jointCount; i++) {
      const at = 2 * JOINT_SIZE * i + Joint.Body;
      if (!keep(bodies[words[at]], bodies[words[at + 1]])) continue;
      if (kept < i) joints.copyWithin(JOINT_SIZE * kept, JOINT_SIZE * i, JOINT_SIZE * (i + 1));
      kept++;
    }
    this.jointCount = kept;
  }

  /** Finds the contact vertex of each body that is nearest to the point, or -1 if none is within reach. */
  private searchNearest(bodies: readonly Body[], x: number, y: number, z: number): void {
    const { hashSpot, hashNext, hashHead, hashOwner } = this;
    for (const body of bodies) {
      body.nearestVertex = -1;
      body.nearestDistance = 2 * REACH * REACH;
    }
    const hx = Math.round(x / HASH_CELL), hy = Math.round(y / HASH_CELL), hz = Math.round(z / HASH_CELL);
    for (let i = hx - 1; i <= hx; i++) {
      for (let j = hy - 1; j <= hy; j++) {
        for (let k = hz - 1; k <= hz; k++) {
          for (let e = hashHead[hash(i, j, k)]; e >= 0; e = hashNext[e]) {
            const o = 3 * e;
            const dx = hashSpot[o] - x, dy = hashSpot[o + 1] - y, dz = hashSpot[o + 2] - z;
            const distance = dx * dx + dy * dy + dz * dz;
            const owner = hashOwner[e];
            if (distance >= owner.nearestDistance) continue;
            owner.nearestDistance = distance;
            owner.nearestVertex = this.hashVertex[e];
          }
        }
      }
    }
  }

  /** Adds a contact between a contact point and the nearest surface around `near`, a vertex of another body. */
  private addJoint(body: Body, other: Body, near: number, id: number, slot: number, x: number, y: number, z: number, reach: number): void {
    this.pool.reserve("joints", JOINT_SIZE * (this.jointCount + 1));
    const { contactNormal, contactCell, contactWeight, cellWelded } = this.pool;
    const mx = contactNormal[id * 3], my = contactNormal[id * 3 + 1], mz = contactNormal[id * 3 + 2];
    const { cell, uvw } = other.shape.embedding;
    const otherCell = other.firstCell + cell[near];
    if (cellWelded[contactCell[id]] && cellWelded[otherCell]) return;

    const { surfacePosition: p, ringStart, ringTriangles, seamless } = other;
    const corners = other.shape.surface.indices;
    const face = this.face;
    let nearest = Infinity;
    let nearestTriangle = 0;
    let ia = 0, ib = 0, ic = 0, fa = 0, fb = 0, fc = 0;
    let hub = seamless[near];
    for (let step = 0; step < 4; step++) {
      let improved = false;
      for (let r = ringStart[hub]; r < ringStart[hub + 1]; r++) {
        const t = ringTriangles[r] * 3;
        this.measureTriangle(other, t, x, y, z);
        if (this.triangle[0] >= nearest - SAME_POINT) continue;
        nearest = this.triangle[0];
        fa = this.triangle[1]; fb = this.triangle[2]; fc = this.triangle[3];
        nearestTriangle = t;
        ia = corners[t]; ib = corners[t + 1]; ic = corners[t + 2];
        improved = true;
      }
      const next = seamless[fa >= fb && fa >= fc ? ia : fb >= fc ? ib : ic];
      if (!improved || next === hub) break;
      hub = next;
    }
    if (nearest === Infinity) return;

    // The normals of all triangles that share the closest point tell the true side together. At a vertex
    // each must count by its angle there, or many slim triangles outvote one wide one.
    const atVertex = Math.max(fa, fb, fc) > 1 - 1e-6;
    hub = seamless[fa >= fb && fa >= fc ? ia : fb >= fc ? ib : ic];
    let sx = 0, sy = 0, sz = 0;
    const inside = Math.min(fa, fb, fc) > 1e-6;
    if (inside && faceNormal(p, corners, nearestTriangle, face)) {
      sx = face[0];
      sy = face[1];
      sz = face[2];
    }
    for (let r = ringStart[hub]; !inside && r < ringStart[hub + 1]; r++) {
      const t = ringTriangles[r] * 3;
      this.measureTriangle(other, t, x, y, z);
      if (this.triangle[0] > nearest + SAME_POINT || !faceNormal(p, corners, t, face)) continue;
      const corner = seamless[corners[t]] === hub ? 0 : seamless[corners[t + 1]] === hub ? 1 : 2;
      const share = atVertex ? angleAt(p, corners[t + corner], corners[t + ((corner + 1) % 3)], corners[t + ((corner + 2) % 3)]) : 1;
      sx += share * face[0];
      sy += share * face[1];
      sz += share * face[2];
    }
    ia *= 3;
    ib *= 3;
    ic *= 3;
    let nx = x - fa * p[ia] - fb * p[ib] - fc * p[ic];
    let ny = y - fa * p[ia + 1] - fb * p[ib + 1] - fc * p[ic + 1];
    let nz = z - fa * p[ia + 2] - fb * p[ib + 2] - fc * p[ic + 2];
    const height = nx * sx + ny * sy + nz * sz;
    let gap = Math.sqrt(nearest);
    if (gap > 1e-4) {
      if (height < 0) gap = -gap;
      nx /= gap;
      ny /= gap;
      nz /= gap;
    } else {
      const length = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (length < 1e-6) return;
      gap = height / length;
      nx = sx / length;
      ny = sy / length;
      nz = sz / length;
    }
    if (gap > reach) return;
    // Surfaces that look the same way lie side by side, like the skins of two slices. A contact that
    // already carries load is kept more readily, or points at an edge would flicker.
    if (nx * mx + ny * my + nz * mz > (slot >= 0 && this.pool.lastLoad[slot] > 0 ? 0.6 : 0.3)) return;

    const { joints } = this.pool;
    const words = this.pool.wordsOf(joints);
    const at = JOINT_SIZE * this.jointCount++;
    words[2 * at + Joint.Wait] = 0;
    words[2 * at + Joint.Cell] = contactCell[id];
    words[2 * at + Joint.Cell + 1] = otherCell;
    for (let k = 0; k < 8; k++) joints[at + Joint.Weights + k] = contactWeight[8 * id + k];

    // The touched point, expressed in the cell of the vertex `near` through rest space.
    const rest = other.shape.surface.rest;
    const scale = 1 / other.shape.lattice.cellSize;
    const local = this.triangle;
    for (let k = 0; k < 3; k++) {
      const touched = fa * rest[ia + k] + fb * rest[ib + k] + fc * rest[ic + k];
      local[k] = uvw[near * 3 + k] + (touched - rest[near * 3 + k]) * scale;
      const world = fa * p[ia + k] + fb * p[ib + k] + fc * p[ic + k];
      joints[at + Joint.Anchor + k] = this.pool.contactPoint[3 * id + k] - world;
    }
    cornerWeights(local, 0, joints, at + Joint.Weights + 8);
    joints[at + Joint.Normal] = nx;
    joints[at + Joint.Normal + 1] = ny;
    joints[at + Joint.Normal + 2] = nz;
    const { a, b } = this;
    this.blend(this.pool.v, contactCell[id], joints, at + Joint.Weights, a);
    this.blend(this.pool.v, otherCell, joints, at + Joint.Weights + 8, b);
    joints[at + Joint.Speed] = Math.max(0, (b[0] - a[0]) * nx + (b[1] - a[1]) * ny + (b[2] - a[2]) * nz);
    joints[at + Joint.Inverse] = this.inverseMass(contactCell[id], joints, at + Joint.Weights);
    joints[at + Joint.Inverse + 1] = this.inverseMass(otherCell, joints, at + Joint.Weights + 8);
    if (slot < 0) slot = this.takeSlot(id, other);
    words[2 * at + Joint.Slot] = slot;
    this.lastVertex[slot] = gap > -TRUSTED_OVERLAP ? hub : -1;
    words[2 * at + Joint.Body] = body.index;
    words[2 * at + Joint.Body + 1] = other.index;
  }

  /** Walks along the mesh from `vertex` to the vertex nearest to the point. */
  private descend(body: Body, vertex: number, x: number, y: number, z: number): number {
    const { ringStart, ringTriangles, seamless, surfacePosition: p } = body;
    const { indices } = body.shape.surface;
    this.place(body, vertex);
    let distance = (p[3 * vertex] - x) ** 2 + (p[3 * vertex + 1] - y) ** 2 + (p[3 * vertex + 2] - z) ** 2;
    let hub = seamless[vertex];
    for (let step = 0; step < MAX_WALK; step++) {
      let next = hub;
      for (let r = ringStart[hub]; r < ringStart[hub + 1]; r++) {
        // The mesh is closed, so the corners that follow the hub are all of its neighbours.
        const t = ringTriangles[r] * 3;
        const v = seamless[indices[t]] === hub ? indices[t + 1] : seamless[indices[t + 1]] === hub ? indices[t + 2] : indices[t];
        this.place(body, v);
        const o = v * 3;
        const d = (p[o] - x) ** 2 + (p[o + 1] - y) ** 2 + (p[o + 2] - z) ** 2;
        if (d < distance) {
          distance = d;
          next = v;
        }
      }
      if (next === hub) break;
      hub = seamless[next];
    }
    return hub;
  }

  /** Writes the closest point of a triangle to `this.triangle`. */
  private measureTriangle(body: Body, t: number, x: number, y: number, z: number): void {
    const { indices } = body.shape.surface;
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    this.place(body, a);
    this.place(body, b);
    this.place(body, c);
    closestOnTriangle(body.surfacePosition, a * 3, b * 3, c * 3, x, y, z, this.triangle);
  }

  /** Computes the deformed position of one vertex, once per contact search. */
  private place(body: Body, vertex: number): void {
    if (body.vertexStamp[vertex] === this.stamp) return;
    body.vertexStamp[vertex] = this.stamp;
    const { cell, uvw } = body.shape.embedding;
    const o = vertex * 3;
    pointInCell(this.pool.x, this.pool.cells, body.firstCell + cell[vertex], uvw[o], uvw[o + 1], uvw[o + 2], body.surfacePosition, o);
  }

  /** The value of a node quantity at a point of a cell. */
  private blend(of: Float64Array, cell: number, weights: Float64Array, at: number, out: Float64Array): void {
    const { cells } = this.pool;
    const c = cell * 8;
    let px = 0, py = 0, pz = 0;
    for (let k = 0; k < 8; k++) {
      const i = cells[c + k] * 3;
      const b = weights[at + k];
      px += b * of[i];
      py += b * of[i + 1];
      pz += b * of[i + 2];
    }
    out[0] = px;
    out[1] = py;
    out[2] = pz;
  }

  private inverseMass(cell: number, weights: Float64Array, at: number): number {
    const { cells, invMass } = this.pool;
    let sum = 0;
    for (let k = 0; k < 8; k++) sum += weights[at + k] ** 2 * invMass[cells[cell * 8 + k]];
    return sum;
  }
}

function outside(from: number, travel: number, limit: number): boolean {
  return Math.min(from, from - travel) > limit || Math.max(from, from - travel) < -limit;
}

export function boxesMeet(a: Body, b: Body, margin: number): boolean {
  for (let k = 0; k < 3; k++) if (a.low[k] > b.high[k] + margin || b.low[k] > a.high[k] + margin) return false;
  return true;
}

function inBox({ low, high }: Body, x: number, y: number, z: number, margin: number): boolean {
  return (
    x > low[0] - margin && x < high[0] + margin && y > low[1] - margin && y < high[1] + margin && z > low[2] - margin && z < high[2] + margin
  );
}

function reachOf(a: Body, b: Body, span: number): number {
  return Math.min(REACH, NEARBY + relativeSpeed(a, b) * span);
}

/** Bound on the speed of any part of one body relative to any part of the other. */
function relativeSpeed(a: Body, b: Body): number {
  const x = a.drift[0] - b.drift[0], y = a.drift[1] - b.drift[1], z = a.drift[2] - b.drift[2];
  return Math.sqrt(x * x + y * y + z * z) + a.spread + b.spread;
}

function hash(i: number, j: number, k: number): number {
  return ((Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)) >>> 0) & (HASH_SIZE - 1);
}

function finite(v: ArrayLike<number>): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function ensure<T extends Uint8Array | Uint32Array | Int32Array | Float64Array>(array: T, length: number): T {
  if (array.length >= length) return array;
  const grown = new (array.constructor as new (n: number) => T)(Math.max(length, 2 * array.length));
  grown.set(array);
  return grown;
}

/** Unit normal of the triangle whose corners start at `t`. Returns false if it has no area. */
function faceNormal(p: Float32Array, corners: Uint32Array, t: number, out: Float64Array): boolean {
  const a = corners[t] * 3, b = corners[t + 1] * 3, c = corners[t + 2] * 3;
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
  const area = Math.sqrt(x * x + y * y + z * z);
  if (area < 1e-10) return false;
  out[0] = x / area;
  out[1] = y / area;
  out[2] = z / area;
  return true;
}

/** The angle at vertex `a` of the triangle a, b, c. */
function angleAt(p: Float32Array, a: number, b: number, c: number): number {
  const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
  const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
  const length = Math.sqrt((ux * ux + uy * uy + uz * uz) * (vx * vx + vy * vy + vz * vz));
  return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / length)));
}

/** Writes squared distance and the barycentric weights of the closest point (Ericson 2005, 5.1.5). */
function closestOnTriangle(
  p: Float32Array, a: number, b: number, c: number, x: number, y: number, z: number, out: Float64Array,
): void {
  const abx = p[b] - p[a], aby = p[b + 1] - p[a + 1], abz = p[b + 2] - p[a + 2];
  const acx = p[c] - p[a], acy = p[c + 1] - p[a + 1], acz = p[c + 2] - p[a + 2];
  const apx = x - p[a], apy = y - p[a + 1], apz = z - p[a + 2];
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const bpx = x - p[b], bpy = y - p[b + 1], bpz = z - p[b + 2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  const cpx = x - p[c], cpy = y - p[c + 1], cpz = z - p[c + 2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  const va = d3 * d6 - d5 * d4, vb = d5 * d2 - d1 * d6, vc = d1 * d4 - d3 * d2;
  let v = 0, w = 0;
  if (d1 <= 0 && d2 <= 0) {
    v = w = 0;
  } else if (d3 >= 0 && d4 <= d3) {
    v = 1;
  } else if (d6 >= 0 && d5 <= d6) {
    w = 1;
  } else if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    v = d1 / (d1 - d3);
  } else if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    w = d2 / (d2 - d6);
  } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    v = 1 - w;
  } else {
    const sum = va + vb + vc;
    if (sum !== 0) {
      v = vb / sum;
      w = vc / sum;
    }
  }
  const dx = apx - v * abx - w * acx, dy = apy - v * aby - w * acy, dz = apz - v * abz - w * acz;
  out[0] = dx * dx + dy * dy + dz * dz;
  out[1] = 1 - v - w;
  out[2] = v;
  out[3] = w;
}
