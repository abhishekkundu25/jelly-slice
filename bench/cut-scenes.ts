import type { BodyShape, BodyState, CutPlane, CutResult, DeformedSurface, MouldId, Physics, Vec3 } from "../src/core/types.ts";

export const FRAME = 1 / 60;
export const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus"];

/** One version of the geometry and physics code. */
export interface Engine {
  createMould(id: MouldId): BodyShape;
  cutBody(state: BodyState, plane: CutPlane): CutResult | null;
  deformSurface(shape: BodyShape, nodes: Float32Array, out: DeformedSurface): void;
  createPhysics(): Physics;
  /** What the renderer keeps to close the seams of cuts. */
  createSeams(): Seams;
}

interface Seams {
  add(id: number, shape: BodyShape, surface: DeformedSurface): Float32Array;
  remove(id: number): void;
  update(): number[];
}

/** What a cut makes the page do: cut the geometry, make the bodies, deform their skin, find what faces what, and step the world. */
export const STAGES = ["cut", "split", "show", "seams", "step"] as const;
export type Stage = (typeof STAGES)[number];

/** The work of one frame of a scene, in milliseconds. */
export interface Frame extends Record<Stage, number> {
  cuts: number;
}

const NOTHING: Frame = { cuts: 0, cut: 0, split: 0, show: 0, seams: 0, step: 0 };

/** A deterministic source of numbers from 0 to 1. */
export function randomOf(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** The parts of `Lab` in src/app and of the renderer that touch geometry and physics, with a clock on every stage. */
export class Bench {
  readonly physics: Physics;
  readonly surfaces = new Map<number, DeformedSurface>();
  readonly gaps = new Map<number, Float32Array>();
  readonly frames: Frame[] = [];
  readonly results: (CutResult | null)[] = [];
  private now: Frame = { ...NOTHING };
  readonly engine: Engine;
  private readonly seams: Seams;

  constructor(engine: Engine) {
    this.seams = engine.createSeams();
    this.engine = engine;
    this.physics = engine.createPhysics();
  }

  /** The same as `Lab.warmUp`. */
  warmUp(): void {
    const { physics, engine } = this;
    const state = physics.addBody(engine.createMould("cube"), [0, 0.2, 0]);
    for (let i = 0; i < 20; i++) physics.step(FRAME);
    physics.raycast([0, 3, 0], [0, -1, 0]);
    for (const roughness of [0, 0.05]) {
      const result = engine.cutBody(state, { origin: [0, 0.5, 0], normal: [1, 0, 0], roughness, seed: 1 });
      if (!result || roughness === 0) continue;
      physics.splitBody(state.id, result, false);
      for (let i = 0; i < 20; i++) physics.step(FRAME);
    }
    physics.clear();
    physics.drainImpacts();
    physics.drainTears();
  }

  add(id: MouldId, offset: Vec3): void {
    this.show(this.physics.addBody(this.engine.createMould(id), offset));
  }

  cut(id: number, plane: CutPlane, welded: boolean): BodyState[] {
    const body = this.physics.bodies.get(id)!;
    const result = this.clock("cut", () => this.engine.cutBody(body, plane));
    this.results.push(result);
    if (!result) return [];
    this.now.cuts++;
    const pieces = this.clock("split", () => this.physics.splitBody(id, result, welded));
    this.surfaces.delete(id);
    this.gaps.delete(id);
    this.clock("seams", () => this.seams.remove(id));
    pieces.forEach((piece) => this.show(piece));
    return pieces;
  }

  step(count = 1): void {
    for (let i = 0; i < count; i++) {
      this.clock("step", () => this.physics.step(FRAME));
      this.clock("show", () => {
        for (const body of this.physics.bodies.values()) {
          if (body.velocity.some((v) => v !== 0)) this.engine.deformSurface(body.shape, body.position, this.surfaces.get(body.id)!);
        }
      });
      this.clock("seams", () => this.seams.update());
      this.frames.push(this.now);
      this.now = { ...NOTHING };
    }
  }

  private show(body: BodyState): void {
    const size = body.shape.surface.rest.length;
    const surface = { position: new Float32Array(size), normal: new Float32Array(size) };
    this.clock("show", () => this.engine.deformSurface(body.shape, body.position, surface));
    this.surfaces.set(body.id, surface);
    this.gaps.set(body.id, this.clock("seams", () => this.seams.add(body.id, body.shape, surface)));
  }

  private clock<T>(stage: Stage, run: () => T): T {
    const start = performance.now();
    const out = run();
    this.now[stage] += performance.now() - start;
    return out;
  }
}

function unit(x: number, y: number, z: number): Vec3 {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}

/** Slices everything along one plane like the knife: joined at first, and let go from the top down. */
function slice(bench: Bench, origin: Vec3, normal: Vec3): void {
  for (const id of [...bench.physics.bodies.keys()]) bench.cut(id, { origin, normal, roughness: 0, seed: 1 }, true);
  bench.step();
  for (const height of [1, 0.6, 0.2, -1]) {
    bench.physics.releaseWelds((_x, y) => y > height);
    bench.step(2);
  }
  bench.step(6);
}

function centreOf(body: BodyState): Vec3 {
  const sum = [0, 0, 0];
  for (let i = 0; i < body.position.length; i++) sum[i % 3] += body.position[i];
  const count = body.position.length / 3;
  return [sum[0] / count, sum[1] / count, sum[2] / count];
}

/** Cuts per frame of a smash. The mallet has a budget in milliseconds, which would make the scene depend on the speed. */
export const CUTS_PER_FRAME = 3;

export const SCENES: Record<string, (bench: Bench, mould: MouldId) => void> = {
  /** Four slices of a wobbling jelly, up to 8 or more pieces. */
  slice(bench, mould) {
    bench.add(mould, [0, 0.05, 0]);
    bench.step(12);
    bench.physics.impulse([0, 1.2, 0], 1.6, [5, 0, 2]);
    bench.step(5);
    slice(bench, [0.02, 0.4, 0.01], unit(1, 0.05, 0.2));
    slice(bench, [0, 0.4, 0.05], unit(-0.1, 0, 1));
    slice(bench, [0, 0.45, 0], unit(0.05, 1, 0.1));
    slice(bench, [0.3, 0.4, 0], unit(1, 0, -0.3));
  },
  /** A hand pulls until the jelly tears, three times. */
  tear(bench, mould) {
    bench.add(mould, [0, 0.02, 0]);
    bench.step(10);
    const random = randomOf(17);
    for (let i = 0; i < 3; i++) {
      const body = [...bench.physics.bodies.values()].reduce((a, b) => (a.shape.volume > b.shape.volume ? a : b));
      const [x, y, z] = centreOf(body);
      const grab = bench.physics.grab(body.id, [x + 0.3, y + 0.35, z], 0.4);
      for (let f = 1; f <= 14; f++) {
        bench.physics.moveGrab(grab, [x + 0.3 + 0.05 * f, y + 0.35 + 0.05 * f, z]);
        bench.step();
      }
      const normal = unit(1, 0.8 * random(), random() - 0.5);
      bench.cut(body.id, { origin: [x + 0.25, y + 0.15, z], normal, roughness: 0.07, seed: i + 3 }, true);
      for (let radius = 0.2; radius < 2.6; radius += 0.15) {
        bench.physics.releaseWelds((a, b, c) => (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2 < radius ** 2);
        bench.step();
      }
      bench.physics.releaseGrab(grab);
      bench.step(5);
    }
  },
  /** The mallet: every piece in two, four times over, and then the pieces burst apart. */
  smash(bench, mould) {
    bench.add(mould, [0, 0.02, 0]);
    bench.step(20);
    bench.physics.impulse([0, 1, 0], 1.3, [0, -9, 0]);
    bench.step();
    const random = randomOf(4711);
    const whole = [...bench.physics.bodies.values()][0].shape.volume;
    const toCut = [...bench.physics.bodies.values()].map((body) => ({ body, rounds: 4 }));
    for (let done = 1; toCut.length > 0; done++) {
      const { body, rounds } = toCut.shift()!;
      if (body.shape.volume / whole < 0.05) continue;
      const p = bench.surfaces.get(body.id)!.position;
      const angle = random() * 2 * Math.PI;
      const at = 3 * Math.floor((random() * p.length) / 3);
      const centre = centreOf(body);
      const origin = [0, 1, 2].map((k) => p[at + k] + 0.72 * (centre[k] - p[at + k])) as unknown as Vec3;
      const plane = { origin, normal: unit(Math.cos(angle), (random() - 0.5) * 1.3, Math.sin(angle)), roughness: 0.09, seed: Math.floor(random() * 1e6) };
      for (const piece of bench.cut(body.id, plane, false)) if (rounds > 1) toCut.push({ body: piece, rounds: rounds - 1 });
      if (done % CUTS_PER_FRAME === 0) bench.step();
    }
    bench.physics.blast([0, 0.2, 0], 1.6, 6);
    bench.step(40);
  },
};
