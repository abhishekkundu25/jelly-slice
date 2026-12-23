import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { Gadget } from "../src/app/gadget.ts";
import { createGrinder } from "../src/app/grinder.ts";
import { createHole } from "../src/app/hole.ts";
import { Lab, type Piece } from "../src/app/lab.ts";
import type { Bench } from "../src/app/tool.ts";
import { View } from "../src/app/view.ts";
import { GRINDER } from "../src/core/grinder.ts";
import type { MouldId, Vec3 } from "../src/core/types.ts";
import { createMould } from "../src/geometry/index.ts";
import { FLAVOURS, LIQUIDS } from "../src/render/index.ts";

const FRAME = 1 / 60;
const WIDTH = 1440, HEIGHT = 900;
const flavour = FLAVOURS[0]!;
const [X, , Z] = GRINDER.place;
const ABOVE_FUNNEL: Vec3 = [X, 2.4, Z];
const BESIDE_HOLE: Vec3 = [1.2, 0.8, 0];

/** The app without picture and sound, with one gadget that is already there. */
class Scene {
  readonly lab: Lab;
  readonly gadget: Gadget;
  readonly calls = new Map<string, number>();
  private readonly view: View;
  private readonly camera = new THREE.PerspectiveCamera(28, WIDTH / HEIGHT, 0.1, 100);

  constructor(create: (bench: Bench) => Gadget) {
    const spy = new Proxy({}, { get: (_, name: string) => () => void this.calls.set(name, this.count(name) + 1) }) as never;
    const canvas = { clientWidth: WIDTH, clientHeight: HEIGHT, getBoundingClientRect: () => ({ left: 0, bottom: HEIGHT }) } as HTMLCanvasElement;
    this.view = new View(this.camera, canvas);
    this.lab = new Lab(spy, spy, this.view);
    Object.assign(this.lab.physics.material, { firmness: 0.415, damping: 0.247 });
    this.gadget = create({ lab: this.lab, view: this.view, stage: spy, audio: spy });
    this.gadget.on = true;
    this.wait(1);
  }

  put(mould: MouldId, at: Vec3): void {
    this.lab.add(createMould(mould), { jelly: 0, flavour, clear: false, mould, size: 1 }, at, [0, 0, 0]);
  }

  wait(seconds: number): void {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) this.frame();
  }

  /** Runs until `done`. Returns the seconds it took. */
  until(done: () => boolean, limit: number): number {
    let frames = 0;
    while (!done() && frames * FRAME < limit) {
      this.frame();
      frames++;
    }
    expect(done()).toBe(true);
    return frames * FRAME;
  }

  count(name: string): number {
    return this.calls.get(name) ?? 0;
  }

  get volumes(): number[] {
    return [...this.lab.pieces.values()].map((piece) => piece.state.shape.volume);
  }

  get volume(): number {
    return this.volumes.reduce((sum, volume) => sum + volume, 0);
  }

  pixel(point: THREE.Vector3): { x: number; y: number } {
    const { x, y } = point.clone().project(this.camera);
    return { x: ((x + 1) * WIDTH) / 2, y: ((1 - y) * HEIGHT) / 2 };
  }

  frame(): void {
    this.view.update(FRAME);
    this.gadget.update(this.lab.rewinding ? 0 : FRAME, FRAME);
    this.lab.physics.tools = this.gadget.colliders;
    this.lab.step(FRAME, false);
    for (const { state } of this.lab.pieces.values()) {
      if (!state.position.every((x) => Math.abs(x) < 20)) throw new Error("the jelly exploded");
    }
  }
}

const MOULDS: MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel"];
const CUBE = 0.04;
/** Nothing is left but the little cubes that the grinder makes. */
const isGround = (scene: Scene) => scene.volumes.every((volume) => volume < CUBE);

describe("black hole", () => {
  test.each(MOULDS)("eats a %s beside it bit by bit", (mould) => {
    const scene = new Scene(createHole);
    scene.put(mould, BESIDE_HOLE);
    scene.until(() => scene.lab.pieces.size === 0, 10);
    expect(scene.count("gulp")).toBeGreaterThanOrEqual(3);
  });

  test("only tugs at jelly far away", () => {
    const scene = new Scene(createHole);
    scene.put("pudding", [-1.6, 0, 0]);
    scene.wait(3);
    expect(scene.lab.pieces.size).toBe(1);
    const [id] = scene.lab.pieces.keys();
    expect(scene.lab.centre(id!).x).toBeLessThan(-1);
  });

  test("can be moved, and only when it is taken hold of", () => {
    const scene = new Scene(createHole);
    const home = new THREE.Vector3(1.9, 1.75, 0), left = new THREE.Vector3(-1.9, 1.5, 0);
    expect(scene.gadget.press(scene.pixel(left))).toBe(false);
    expect(scene.gadget.press(scene.pixel(home))).toBe(true);
    scene.gadget.drag(scene.pixel(left));
    scene.wait(1);
    scene.gadget.lift();
    expect(scene.gadget.press(scene.pixel(home))).toBe(false);
    expect(scene.gadget.press(scene.pixel(left))).toBe(true);
  });

  test("leaves nothing stuck to the table below it", () => {
    const scene = new Scene(createHole);
    scene.gadget.on = false;
    scene.wait(1);
    scene.put("pudding", [1.6, 0.02, 0]);
    const [whole] = scene.lab.pieces.keys();
    const [top, slab] = scene.lab
      .cut(whole!, { origin: [1.6, 0.15, 0], normal: [0, 1, 0], roughness: 0, seed: 1 }, false)
      .sort((a, b) => b.size - a.size);
    scene.lab.remove(top!.state.id);
    expect(slab!.state.shape.volume).toBeLessThan(0.42);
    scene.wait(1.5);
    scene.gadget.on = true;
    scene.until(() => scene.lab.pieces.size === 0, 10);
  });

  test("lets go of everything when it closes", () => {
    const scene = new Scene(createHole);
    scene.put("cube", BESIDE_HOLE);
    scene.wait(1);
    scene.gadget.on = false;
    scene.wait(1);
    expect(scene.gadget.present).toBe(false);
    expect(scene.lab.warp).toBeNull();
    scene.wait(3);
    for (const id of scene.lab.pieces.keys()) {
      expect(scene.lab.physics.bodies.has(id)).toBe(true);
      expect(scene.lab.velocity(id).length()).toBeLessThan(0.5);
    }
  });
});

describe("grinder", () => {
  test.each(MOULDS)("grinds a %s into little cubes", (mould) => {
    const scene = new Scene(createGrinder);
    scene.put(mould, ABOVE_FUNNEL);
    const before = scene.volume;
    scene.wait(0.5);
    expect(scene.volume).toBeCloseTo(before, 2);
    scene.until(() => isGround(scene), 9);
    scene.wait(9);
    expect(scene.count("plop")).toBe(scene.lab.pieces.size);
    const room = (scene.lab.maxPieces - 8) * Math.max(...scene.volumes);
    expect(scene.volume).toBeGreaterThan(0.75 * Math.min(before, room));
    expect(scene.volume).toBeLessThan(1.01 * before);
  });

  test("lets the liquid out of a filled jelly and grinds the shell", () => {
    const scene = new Scene(createGrinder);
    scene.lab.fill(LIQUIDS[0]!);
    scene.lab.drop("cube", flavour);
    const [{ state }] = [...scene.lab.pieces.values()] as [Piece];
    const middle = scene.lab.centre(state.id);
    for (let i = 0; i < state.position.length; i++) state.position[i]! += ABOVE_FUNNEL[i % 3]! - (i % 3 === 1 ? 0.9 : middle.getComponent(i % 3));
    const { liquids } = scene.lab, before = liquids.volume;
    scene.until(() => scene.count("gush") > 0 && isGround(scene), 9);
    expect(liquids.volumeIn(state.id)).toBe(0);
    expect(liquids.volume).toBeCloseTo(before, 2);
  });

  test("does not jam when there is hardly room for more pieces", () => {
    const scene = new Scene(createGrinder);
    scene.lab.maxPieces = 18;
    for (let i = 0; i < 3; i++) {
      scene.put("pudding", ABOVE_FUNNEL);
      scene.until(() => isGround(scene), 9);
      scene.wait(4);
    }
    expect(scene.lab.pieces.size).toBeLessThanOrEqual(18);
  });

  test("moves jelly aside that lies where it appears", () => {
    const scene = new Scene(createGrinder);
    scene.gadget.on = false;
    scene.wait(1);
    scene.put("pudding", [X, 0.02, Z]);
    scene.wait(1);
    scene.gadget.on = true;
    scene.until(() => scene.gadget.colliders.length > 0, 3);
    scene.wait(2);
    const [id] = scene.lab.pieces.keys();
    expect(scene.lab.centre(id!).x).toBeGreaterThan(X + 1);
  });

  test("the cubes come to rest", () => {
    const scene = new Scene(createGrinder);
    scene.put("bear", ABOVE_FUNNEL);
    scene.wait(14);
    expect(scene.lab.energy).toBe(0);
  });
});

test.each([["black hole", createHole, BESIDE_HOLE], ["grinder", createGrinder, ABOVE_FUNNEL]] as const)(
  "rewinding brings back what the %s took",
  (_, create, at) => {
    const scene = new Scene(create);
    scene.put("pudding", at);
    scene.frame();
    const [whole] = scene.lab.pieces.values();
    scene.wait(3);
    const { id } = whole!.state;
    expect(scene.lab.pieces.has(id)).toBe(false);
    while (!scene.lab.pieces.has(id) && scene.lab.rewind(FRAME) > 0) scene.frame();
    expect([...scene.lab.pieces.keys()]).toEqual([id]);
    scene.lab.resume();
    scene.until(() => isGround(scene), 9);
  },
);
