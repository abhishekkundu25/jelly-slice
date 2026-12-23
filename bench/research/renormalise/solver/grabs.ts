import type { Vec3 } from "../../../../src/core/types.ts";
import { perStep } from "./couplings.ts";
import type { Body } from "./body.ts";
import type { Pool } from "../../../reference/physics/pool.ts";

/** Angular frequency of the pull on a fully held node. */
const PULL = 220;
const PULL_DAMPING = 0.12;
const HANDLE_SPEED = 40;

export interface HeldNode {
  readonly body: Body;
  readonly node: number;
  readonly weight: number;
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
}

interface Grab {
  readonly radius: number;
  readonly handle: [number, number, number];
  readonly target: [number, number, number];
  held: HeldNode[];
}

export class Grabs {
  private readonly grabs = new Map<number, Grab>();
  private nextId = 1;

  clear(): void {
    this.grabs.clear();
  }

  grab(pool: Pool, body: Body, point: Vec3, radius: number): number {
    const { x, invMass } = pool;
    const reach = Math.max(radius, 1.1 * body.shape.lattice.cellSize);
    const held: HeldNode[] = [];
    let nearest = Infinity;
    for (let i = 0; i < body.nodeCount; i++) {
      const o = (body.firstNode + i) * 3;
      nearest = Math.min(nearest, Math.hypot(x[o] - point[0], x[o + 1] - point[1], x[o + 2] - point[2]));
    }
    for (let i = 0; i < body.nodeCount; i++) {
      const o = (body.firstNode + i) * 3;
      if (invMass[body.firstNode + i] === 0) continue;
      const dx = x[o] - point[0], dy = x[o + 1] - point[1], dz = x[o + 2] - point[2];
      const t = Math.max(0, Math.hypot(dx, dy, dz) - nearest) / reach;
      if (t < 1) held.push({ body, node: i, weight: (1 - t * t) ** 2, dx, dy, dz });
    }
    loosen(pool, body, held);
    const id = this.nextId++;
    this.grabs.set(id, { radius: reach, handle: [...point], target: [...point], held });
    this.markHeld();
    return id;
  }

  move(id: number, target: Vec3): void {
    const grab = this.grabs.get(id);
    if (!grab || !target.every(Number.isFinite)) return;
    grab.target[0] = target[0];
    grab.target[1] = target[1];
    grab.target[2] = target[2];
  }

  release(id: number): void {
    const grab = this.grabs.get(id);
    this.grabs.delete(id);
    for (const { body } of grab?.held ?? []) body.held = false;
    this.markHeld();
  }

  removeBody(body: Body): void {
    for (const grab of this.grabs.values()) grab.held = grab.held.filter((h) => h.body !== body);
  }

  /** The nodes of a body that are in a hand. */
  heldNodes(body: Body): HeldNode[] {
    return [...this.grabs.values()].flatMap((grab) => grab.held.filter((h) => h.body === body));
  }

  /** After a cut only the piece with the best grip stays in the hand. */
  carryOver(source: Body, copiesOf: (node: number) => readonly (readonly [Body, number])[]): void {
    for (const grab of this.grabs.values()) {
      const grip = new Map<Body, number>();
      const moved: HeldNode[] = [];
      for (const h of grab.held) {
        for (const [body, node] of h.body === source ? copiesOf(h.node) : [[h.body, h.node] as const]) {
          moved.push({ ...h, body, node });
          grip.set(body, (grip.get(body) ?? 0) + h.weight * body.nodeMass[node]);
        }
      }
      const best = Math.max(0, ...grip.values());
      const main = [...grip.keys()].find((body) => grip.get(body) === best);
      grab.held = moved.filter((h) => h.body === main);
    }
    this.markHeld();
  }

  /** `remaining` is the time left until the handle should reach the target. */
  solve(pool: Pool, dt: number, remaining: number, shear: number, gravity: number): void {
    const { x, prev, invMass } = pool;
    const k = Math.min(1, (PULL * dt) ** 2), damp = perStep(PULL_DAMPING, dt);
    for (const { handle, target, held, radius } of this.grabs.values()) {
      if (held.length === 0) continue;
      const hx = target[0] - handle[0], hy = target[1] - handle[1], hz = target[2] - handle[2];
      const share = Math.min(1, dt / remaining, (HANDLE_SPEED * dt) / Math.max(1e-9, Math.hypot(hx, hy, hz)));
      const mx = hx * share, my = hy * share, mz = hz * share;
      handle[0] += mx;
      handle[1] += my;
      handle[2] += mz;

      let weight = 0;
      let last: Body | undefined;
      for (const h of held) {
        if (h.body !== last) weight += h.body.mass;
        last = h.body;
      }
      const limit = (20 * shear * radius * radius + 3 * weight * Math.abs(gravity)) * dt * dt;
      let fx = 0, fy = 0, fz = 0;
      for (let pass = 0, scale = 1; pass < 2; pass++) {
        for (const h of held) {
          const node = h.body.firstNode + h.node;
          const o = node * 3;
          const cx = h.weight * (k * (handle[0] + h.dx - x[o]) + damp * (mx - x[o] + prev[o]));
          const cy = h.weight * (k * (handle[1] + h.dy - x[o + 1]) + damp * (my - x[o + 1] + prev[o + 1]));
          const cz = h.weight * (k * (handle[2] + h.dz - x[o + 2]) + damp * (mz - x[o + 2] + prev[o + 2]));
          if (pass === 0) {
            fx += cx / invMass[node];
            fy += cy / invMass[node];
            fz += cz / invMass[node];
          } else {
            x[o] += cx * scale;
            x[o + 1] += cy * scale;
            x[o + 2] += cz * scale;
          }
        }
        scale = Math.min(1, limit / Math.max(1e-30, Math.hypot(fx, fy, fz)));
      }
    }
  }

  private markHeld(): void {
    for (const grab of this.grabs.values()) for (const { body } of grab.held) body.held = true;
  }
}

/** Whatever holds the jelly near the table, fingers or a spatula, gets under it and breaks the wet film there. */
function loosen({ tableGrip, contactCell, cells }: Pool, body: Body, held: readonly HeldNode[]): void {
  const weight = new Float64Array(body.nodeCount);
  for (const h of held) weight[h.node] = h.weight;
  for (let i = body.firstContact; i < body.firstContact + body.contacts.length; i++) {
    let most = 0;
    for (let k = 0; k < 8; k++) most = Math.max(most, weight[cells[8 * contactCell[i] + k] - body.firstNode]);
    tableGrip[i] *= 1 - most;
  }
}
