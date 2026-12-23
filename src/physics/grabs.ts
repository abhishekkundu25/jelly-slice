import type { Vec3 } from "../core/types.ts";
import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";

/** Doubles per record of `Grab` and `Held` in native/src/world.rs. */
const GRAB_SIZE = 8;
const HELD_SIZE = 5;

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

  /** Whether a hand is there, even if what it held is gone. */
  get any(): boolean {
    return this.grabs.size > 0;
  }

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

  /** Hands the grabs over to the kernel for the substeps that follow. */
  send(pool: Pool, dt: number, shear: number, gravity: number): void {
    const active = this.active();
    pool.reserve("grabs", GRAB_SIZE * active.length);
    pool.reserve("held", HELD_SIZE * active.reduce((sum, grab) => sum + grab.held.length, 0));
    pool.setCount("grabs", active.length);
    const { grabs, held } = pool;
    const grabWords = pool.wordsOf(grabs), heldWords = pool.wordsOf(held);
    let first = 0;
    active.forEach((grab, i) => {
      let weight = 0;
      let last: Body | undefined;
      grab.held.forEach((h, n) => {
        if (h.body !== last) weight += h.body.mass;
        last = h.body;
        const at = HELD_SIZE * (first + n);
        heldWords[2 * at] = h.body.firstNode + h.node;
        held.set([h.weight, h.dx, h.dy, h.dz], at + 1);
      });
      const limit = (20 * shear * grab.radius * grab.radius + 3 * weight * Math.abs(gravity)) * dt * dt;
      grabs.set([...grab.handle, ...grab.target, limit], GRAB_SIZE * i);
      grabWords.set([first, grab.held.length], 2 * GRAB_SIZE * i + 14);
      first += grab.held.length;
    });
  }

  /** Takes back how far the handles came. */
  receive(pool: Pool): void {
    this.active().forEach(({ handle }, i) => handle.forEach((_, k) => (handle[k] = pool.grabs[GRAB_SIZE * i + k])));
  }

  private active(): Grab[] {
    return [...this.grabs.values()].filter((grab) => grab.held.length > 0);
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
