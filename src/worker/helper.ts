import { makeSound } from "../audio/larder.ts";
import { renderLoops } from "../audio/loops.ts";
import type { BodyShape, BodyState, CutPlane, CutResult, DeformedSurface, MouldId } from "../core/types.ts";
import { createMould, cutBody, deformSurface } from "../geometry/index.ts";
import { derive } from "../physics/derive.ts";
import { createPhysics, SUBSTEP } from "../physics/index.ts";
import type { Order, Report, ShapeKey } from "./messages.ts";

type Post = (report: Report, transfer: ArrayBuffer[]) => void;
type Of<Kind extends Order["kind"]> = Extract<Order, { kind: Kind }>;

/** Views of the parts of a block that hold the visible surface of one body. */
export function surfaceIn(skins: ArrayBuffer, at: number, { surface }: BodyShape): DeformedSurface {
  const { length, byteLength } = surface.rest;
  return { position: new Float32Array(skins, at, length), normal: new Float32Array(skins, at + byteLength, length) };
}

/**
 * The worker's side: does work before the page needs it. All of it is a function of what the orders hold, so that the
 * page gets what it would have worked out itself, to the last bit.
 */
export class Helper {
  private readonly world = createPhysics();
  private readonly shapes = new Map<ShapeKey, BodyShape>();
  private readonly cuts = new Map<ShapeKey, Of<"cut">>();
  private readonly urgent: Of<"sound">[] = [];
  /** Moulds and sounds that nobody waits for. */
  private readonly rest: (Of<"mould"> | Of<"sound"> | Of<"loops">)[] = [];
  /** Moulds that the page has. */
  private readonly given = new Set<MouldId>();
  private lastKey = 0;
  private course = 0;
  /** Steps of the course that are worked out. */
  private index = 0;
  private done = 0;
  private counts: number[] = [];
  /** Comes before the next step. */
  private first: Of<"follow">["cut"] = null;
  private used: ArrayBuffer[] = [];
  private readonly post: Post;
  private readonly random: () => number;

  constructor(post: Post, random = Math.random) {
    this.post = post;
    this.random = random;
  }

  /** The first cuts and steps are slow until the engine has compiled them. */
  warmUp(): void {
    const state = this.world.addBody(createMould("cube"), [0, 0.2, 0]);
    for (const roughness of [0, 0.05]) {
      const result = cutBody(state, { origin: [0, 0.5, 0], normal: [1, 0, 0], roughness, seed: 1 });
      if (!result || roughness === 0) continue;
      this.world.splitBody(state.id, result, false);
      for (let i = 0; i < 20; i++) this.world.step(1 / 60);
    }
    this.world.clear();
  }

  take(order: Order): void {
    switch (order.kind) {
      case "shape":
        this.shapes.set(order.key, order.shape);
        return;
      case "forget":
        this.shapes.delete(order.key);
        return;
      case "follow":
        return this.follow(order);
      case "more":
        this.done = order.done;
        this.counts.push(...order.counts);
        this.used.push(...order.used);
        return;
      case "stop":
        this.counts = [];
        this.first = null;
        return;
      case "cut":
        this.cuts.set(order.key, order);
        return;
      case "mould":
      case "loops":
        this.rest.push(order);
        return;
      case "sound":
        (order.urgent ? this.urgent : this.rest).push(order);
        return;
    }
  }

  /** Does one piece of work, the most urgent first. Returns whether there is more. */
  work(): boolean {
    const [cut] = this.cuts.values();
    if (this.first) {
      const { job, id, plane } = this.first;
      this.first = null;
      const result = this.cut(job, this.world.bodies.get(id)!, plane);
      if (result) this.world.splitBody(id, result, false);
    } else if (cut) {
      this.cuts.delete(cut.key);
      const { job, key, position, plane } = cut;
      const shape = this.shapes.get(key);
      if (shape) this.cut(job, { id: 0, shape, position, velocity: position }, plane);
    } else if (this.urgent.length > 0) this.sound(this.urgent.shift()!);
    else if (this.counts.length > 0) this.step(this.counts.shift()!);
    else if (this.rest.length > 0) {
      const order = this.rest.shift()!;
      if (order.kind === "mould") this.mould(order);
      else if (order.kind === "loops") this.loops();
      else this.sound(order);
    }
    return this.cuts.size + this.urgent.length + this.counts.length + this.rest.length > 0;
  }

  private sound({ recipe }: Of<"sound">): void {
    const samples = makeSound(recipe, this.random);
    this.post({ kind: "sound", recipe, samples }, [samples.buffer]);
  }

  private loops(): void {
    const loops = renderLoops(this.random);
    this.post({ kind: "loops", loops }, Object.values(loops).map((samples) => samples.buffer));
  }

  private follow({ course, bodies, gravity, material, moment, cut, counts }: Of<"follow">): void {
    const { world } = this;
    world.gravity = gravity;
    Object.assign(world.material, material);
    world.follow(bodies.map(({ id, key }) => ({ id, shape: this.shapes.get(key)! })), moment);
    this.keep(moment.block);
    this.course = course;
    this.index = this.done = 0;
    this.counts = [...counts];
    this.first = cut;
  }

  private step(count: number): void {
    const { world, course } = this;
    const index = this.index++;
    world.step(count * SUBSTEP);
    const impacts = world.drainImpacts();
    // The page was faster, but the steps after this one still build on it.
    if (index < this.done) return;
    const { block, joints, nextId } = world.save(this.block(0));
    const moving = [...world.bodies.values()].filter((body) => body.velocity.some((v) => v !== 0));
    const skins = this.block(moving.reduce((sum, { shape }) => sum + 2 * shape.surface.rest.byteLength, 0));
    let at = 0;
    for (const { shape, position } of moving) {
      deformSurface(shape, position, surfaceIn(skins, at, shape));
      at += 2 * shape.surface.rest.byteLength;
    }
    this.post({ kind: "step", course, index, count, block, joints, nextId, impacts, moving: moving.map((body) => body.id), skins }, [block, skins]);
  }

  private keep(block: ArrayBuffer): void {
    this.used.push(block);
    this.used.sort((a, b) => b.byteLength - a.byteLength).splice(8);
  }

  /** Memory of at least this many bytes, the largest that came back if that will do. */
  private block(bytes: number): ArrayBuffer {
    const at = this.used.findIndex((block) => block.byteLength >= bytes);
    return at < 0 ? new ArrayBuffer(bytes) : this.used.splice(at, 1)[0]!;
  }

  private cut(job: number, body: BodyState, plane: CutPlane): CutResult | null {
    const result = cutBody(body, plane);
    const pieces = result?.pieces.map((piece) => piece.shape) ?? [];
    this.post({ kind: "cut", job, result, keys: pieces.map((piece) => this.add(piece)), derived: pieces.map(derive) }, []);
    return result;
  }

  private mould({ mould }: Of<"mould">): void {
    if (this.given.has(mould)) return;
    this.given.add(mould);
    const shape = createMould(mould);
    this.post({ kind: "mould", mould, shape, key: this.add(shape), derived: derive(shape) }, []);
  }

  private add(shape: BodyShape): ShapeKey {
    this.shapes.set(--this.lastKey, shape);
    return this.lastKey;
  }
}
