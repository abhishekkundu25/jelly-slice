import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { createGrinder } from "../src/app/grinder.ts";
import { createHole } from "../src/app/hole.ts";
import { Lab } from "../src/app/lab.ts";
import { View } from "../src/app/view.ts";
import { GRINDER } from "../src/core/grinder.ts";
import type { MouldId } from "../src/core/types.ts";
import { Keeper } from "../src/liquid/keeper.ts";
import { HELLO, type Answer, type Mail } from "../src/liquid/messages.ts";
import { MOTION } from "../src/liquid/mesher.ts";
import type { Line, RemoteLiquids } from "../src/liquid/remote.ts";
import { Thermostat } from "../src/liquid/thermostat.ts";
import { DEFAULT_GRAVITY } from "../src/physics/material.ts";
import { FLAVOURS, LIQUIDS } from "../src/render/index.ts";

const FRAME = 1 / 60;
const [flavour] = FLAVOURS, [honey] = LIQUIDS;

function randomOf(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** A line to a keeper on the same thread that gets time only when `run` is called. */
class SlowLine implements Line {
  onAnswer: Line["onAnswer"] = null;
  onEnd: Line["onEnd"] = null;
  isClosed = false;
  most = 0;
  private readonly mail: Mail[] = [];
  private readonly answers: Answer[] = [];
  readonly keeper: Keeper;

  constructor(names: readonly string[]) {
    this.keeper = new Keeper(names, false, (answer, transfer) => this.answers.push(structuredClone(answer, { transfer })));
  }

  send(mail: Mail, transfer: ArrayBuffer[]): void {
    this.mail.push(structuredClone(mail, { transfer }));
    this.most = Math.max(this.most, this.mail.length);
  }

  close(): void {
    this.isClosed = true;
  }

  /** Lets the keeper read so many letters, and delivers what it has answered. */
  run(letters: number): void {
    for (const mail of this.mail.splice(0, letters)) this.keeper.take(mail);
    for (const answer of this.answers.splice(0)) this.onAnswer?.(answer);
  }
}

/** The app without picture and sound. */
class Scene {
  readonly lab: Lab;
  readonly liquids: RemoteLiquids;
  readonly view: View;
  line: SlowLine | null = null;
  gushes = 0;

  /** `speed` is how many letters the worker reads after a frame. */
  constructor(mould: MouldId, public speed: () => number, isReady = true) {
    const silent = new Proxy({}, { get: () => () => {} }) as never, audio = new Proxy({}, { get: (_, name) => () => void (this.gushes += +(name === "gush")) }) as never;
    const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
    this.view = new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas);
    this.lab = new Lab(silent, audio, this.view);
    this.liquids = this.lab.liquids;
    Object.assign(this.liquids, { open: (names: readonly string[]) => (this.line = new SlowLine(names)) });
    Object.assign(this.lab.physics.material, { firmness: 0.415, damping: 0.247 });
    this.lab.fill(honey!);
    this.lab.reset(mould, flavour!);
    if (isReady) this.line!.onAnswer!(HELLO);
    this.run(1.5);
  }

  frame(): void {
    this.lab.begin();
    this.lab.step(FRAME, false);
    this.after();
  }

  after(): void {
    this.lab.prepare();
    // The picture asks for these.
    void this.liquids.film;
    for (const id of this.lab.pieces.keys()) void this.liquids.viewOf(id);
    this.line?.run(this.speed());
  }

  run(seconds: number): void {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) this.frame();
  }

  rests(seconds: number): boolean {
    for (let i = 0; i < seconds / FRAME && this.liquids.moves; i++) this.frame();
    return !this.liquids.moves;
  }

  cut(normal: THREE.Vector3, push: number): number[] {
    const ids: number[] = [];
    for (const id of [...this.lab.pieces.keys()]) {
      const { x, y, z } = this.lab.centre(id);
      for (const { state } of this.lab.cut(id, { origin: [x, y, z], normal: normal.toArray(), roughness: 0, seed: 1 }, false)) {
        ids.push(state.id);
        this.lab.push(state.id, normal.clone().multiplyScalar(push * Math.sign(this.lab.centre(state.id).sub(new THREE.Vector3(x, y, z)).dot(normal))));
      }
    }
    return ids;
  }
}

const ACROSS = new THREE.Vector3(1, 0, 0);

test("liquid stays here until a jelly is cut, then the worker has it, and a new game brings it back", () => {
  const scene = new Scene("cube", () => 9), { lab, liquids } = scene;
  const all = liquids.volume;
  expect(liquids.isAway).toBe(false);
  scene.cut(ACROSS, 4);
  expect(liquids.isAway).toBe(true);
  scene.run(0.3);
  expect(liquids.loose.count).toBe(0);
  const { mesh } = liquids.film!;
  expect(mesh.indices).toBeGreaterThan(1000);
  expect(mesh.pieces.length).toBeGreaterThan(0);
  expect(liquids.volume).toBeCloseTo(all, 6);
  lab.reset("cube", flavour!);
  expect(liquids.isAway).toBe(false);
  expect(liquids.film).toBe(null);
  expect(liquids.volume).toBeCloseTo(all, 6);
  scene.cut(ACROSS, 4);
  scene.run(0.3);
  expect(liquids.isAway).toBe(true);
  expect(liquids.volume).toBeCloseTo(all, 6);
});

test.each([["with", DEFAULT_GRAVITY], ["without", 0]])("%s gravity the worker moves liquid as it would move here, to the last bit", (_, gravity) => {
  const scenes = [new Scene("cube", () => 9), new Scene("cube", () => 9, false)] as const;
  for (const { lab } of scenes) lab.physics.gravity = gravity;
  const placesOf = ({ line, liquids }: Scene) => {
    const { count, place, volume } = (liquids.isAway ? (line!.keeper as unknown as { liquids: RemoteLiquids }).liquids : liquids).loose;
    return [...place.subarray(0, 3 * count), ...volume.subarray(0, count)];
  };
  let most = 0;
  for (let frame = 0; frame < 16; frame++) {
    for (const scene of scenes) {
      // Those of the second cut have never moved when the worker first hears of them.
      if (frame === 0) scene.cut(ACROSS, 3);
      if (frame === 9) scene.cut(new THREE.Vector3(0, 0, 1), 0);
      scene.frame();
    }
    const [there, here] = scenes.map(placesOf);
    most = Math.max(most, here!.length);
    expect(there, `frame ${frame}`).toEqual(here);
  }
  expect(most).toBeGreaterThan(4 * 500);
  expect(scenes.map(({ liquids }) => liquids.isAway)).toEqual([true, false]);
});

test.each([["grinder", createGrinder, 0], ["hole", createHole, 1]] as const)("a %s works with a worker too", (name, create, eats) => {
  const scene = new Scene("cube", () => 9), { lab, liquids } = scene, all = liquids.volume;
  scene.cut(ACROSS, 2);
  scene.run(0.3);
  expect(liquids.isAway).toBe(true);
  const silent = new Proxy({}, { get: () => () => {} }) as never, gadget = create({ lab, view: scene.view, stage: silent, audio: silent });
  gadget.on = true;
  const play = (seconds: number) => {
    for (let i = 0; i < seconds / FRAME; i++) {
      gadget.update(FRAME, FRAME);
      lab.physics.tools = gadget.colliders;
      scene.frame();
    }
  };
  play(1);
  const at: readonly [number, number, number] = name === "hole" ? [1, 0.6, 0] : [GRINDER.place[0], 1.9, GRINDER.place[2]];
  for (const [id, { state: { position } }] of lab.pieces) {
    const { x, y, z } = lab.centre(id);
    for (let i = 0; i < position.length; i += 3) (position[i]! += at[0] - x), (position[i + 1]! += at[1] - y), (position[i + 2]! += at[2] - z);
    break;
  }
  play(9);
  expect(liquids.isAway).toBe(true);
  // The hole takes the liquid with the piece it is in. The grinder squeezes it out.
  if (eats) expect(liquids.volume).toBeLessThan(all + 1e-6);
  else expect(liquids.volume).toBeCloseTo(all, 3);
  const within = [...lab.pieces.keys()].reduce((sum, id) => sum + liquids.volumeIn(id), 0);
  expect(within).toBeLessThanOrEqual(liquids.volume + 1e-6);
  expect(within).toBeGreaterThanOrEqual(0);
}, 60_000);

test.each([["fast", () => 9], ["a frame late now and then", undefined], ["far too slow", null]] as const)("with a worker that is %s all of it runs out and comes to rest", (name, speed) => {
  const random = randomOf(5);
  let frame = 0;
  const scene = new Scene("cube", speed ?? (speed === null ? () => +(++frame % 5 === 0) : () => Math.floor(3 * random()))), { liquids } = scene, all = liquids.volume;
  scene.cut(ACROSS, 5);
  scene.run(1);
  expect(liquids.pool.chart).not.toBe(null);
  expect(liquids.isAway).toBe(true);
  expect(scene.gushes, name).toBeGreaterThan(0);
  expect(liquids.volume).toBeCloseTo(all, 6);
  expect(scene.rests(120)).toBe(true);
  expect(liquids.isAway).toBe(true);
  expect(liquids.volume).toBeCloseTo(all, 6);
  // It does not pile up work, and is left alone when there is none.
  expect(scene.line!.most).toBeLessThanOrEqual(2);
  const { version } = liquids;
  scene.run(1);
  expect(liquids.version).toBe(version);
}, 120_000);

test.each([["falls silent", false], ["says so", true]])("when the worker dies and %s, all goes on here", (_, says) => {
  let speed = 9;
  const scene = new Scene("cube", () => speed), { liquids, line } = scene, all = liquids.volume;
  scene.cut(ACROSS, 4);
  scene.run(0.5);
  speed = 0;
  scene.run(0.1);
  // Something happens that it does not learn about.
  scene.cut(new THREE.Vector3(0, 0, 1), 3);
  scene.run(0.2);
  if (says) line!.onEnd!();
  scene.run(says ? 0.1 : 2.2);
  expect(liquids.isAway).toBe(false);
  expect(line!.isClosed).toBe(true);
  expect(liquids.film).toBe(null);
  expect(liquids.loose.count).toBeGreaterThan(100);
  expect(liquids.volume).toBeCloseTo(all, 3);
  expect(scene.rests(120)).toBe(true);
  expect(liquids.volume).toBeCloseTo(all, 3);
}, 60_000);

test("a worker that is never ready changes nothing", () => {
  const scene = new Scene("cube", () => 0, false), { liquids } = scene, all = liquids.volume;
  scene.cut(ACROSS, 4);
  scene.run(0.5);
  expect(liquids.isAway).toBe(false);
  expect(liquids.loose.count).toBeGreaterThan(300);
  expect(liquids.volume).toBeCloseTo(all, 6);
});

test("a new game never shows liquid of the last one, however late that comes", () => {
  let speed = 9;
  const scene = new Scene("cube", () => speed), { lab, liquids } = scene, all = liquids.volume;
  scene.cut(ACROSS, 5);
  scene.run(0.3);
  expect(liquids.film!.mesh.indices).toBeGreaterThan(0);
  speed = 0;
  scene.run(0.1);
  lab.reset("cube", flavour!);
  scene.cut(ACROSS, 0);
  expect(liquids.isAway).toBe(true);
  scene.frame();
  scene.line!.run(9);
  expect(liquids.film!.mesh.indices).toBe(0);
  speed = 9;
  scene.run(0.2);
  expect(liquids.volume).toBeCloseTo(all, 6);
});

test("the same snapshot can be loaded again after liquid has moved on", () => {
  const scene = new Scene("cube", () => 9), { lab, liquids } = scene, all = liquids.volume;
  scene.cut(ACROSS, 4);
  scene.run(0.4);
  const there = () => (scene.line!.keeper as unknown as { liquids: RemoteLiquids }).liquids;
  const shot = liquids.save(), states = [...lab.pieces.values()].map(({ state }) => state);
  scene.frame();
  scene.frame();
  const count = shot.loose.length;
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < 2; i++) {
    liquids.load(shot, states);
    scene.after();
    expect(there().loose.save().length).toBe(count);
    for (const { velocity } of states) velocity.fill(0);
    for (let k = 0; k < 40; k++) {
      liquids.step(FRAME, lab.pieces.values(), DEFAULT_GRAVITY);
      scene.after();
    }
    expect(there().puddle.volume).toBeGreaterThan(0);
  }
  expect(liquids.volume).toBeCloseTo(all, 3);
});

test("liquid that is a frame old is moved to where the jelly is now", () => {
  const scene = new Scene("cube", () => 9), { lab, liquids } = scene;
  const [cup] = scene.cut(ACROSS, 5);
  scene.run(0.4);
  // A jump that the worker cannot have known about.
  const before = lab.centre(cup!);
  lab.push(cup!, new THREE.Vector3(3, 0, 0));
  lab.step(FRAME, false);
  const { mesh: { block, vertices, pieces }, moves, ahead } = liquids.film!, at = pieces.indexOf(cup!);
  expect(ahead).toBeCloseTo(FRAME, 6);
  expect(at).toBeGreaterThanOrEqual(0);
  const bytes = new Uint8Array(block, 12 * vertices, MOTION * vertices), held = Array.from({ length: vertices }, (_, v) => +(bytes[MOTION * v + 12] === at) * bytes[MOTION * v + 14]!);
  expect(held.filter((much) => much > 200).length).toBeGreaterThan(50);
  const [xx, xy, xz, x] = moves.slice(12 * at), way = lab.centre(cup!).x - before.x;
  expect(Math.abs(way)).toBeGreaterThan(0.01);
  expect(xx! * before.x + xy! * before.y + xz! * before.z + x!).toBeCloseTo(way, 3);
});

describe("nothing is lost in random play", () => {
  test.each([[1, 9], [2, 2], [3, 1], [4, 9]])("game %i with up to %i letters a frame", (seed, letters) => {
    const random = randomOf(seed * 7919), moods = randomOf(seed * 104729);
    const scene = new Scene((["cube", "pudding", "heart", "ring"] as const)[seed % 4]!, () => Math.floor(moods() * (letters + 1))), { lab, liquids } = scene;
    if (seed === 4) liquids.thermostat = new Thermostat();
    let all = liquids.volume;
    const settled = () => {
      const { speed } = scene;
      scene.speed = () => 9;
      for (let i = 0; i < 3; i++) scene.frame();
      scene.speed = speed;
      return liquids.volume;
    };
    for (let i = 0; i < 700; i++) {
      const dice = random(), ids = [...lab.pieces.keys()], id = ids[Math.floor(random() * ids.length)]!;
      if (dice < 0.02 && ids.length < 12) scene.cut(new THREE.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize(), 6 * random());
      else if (dice < 0.035) lab.burst(id, random() < 0.3 ? 1 : 0.4, 1.4);
      else if (dice < 0.06) lab.push(id, new THREE.Vector3(6 * random() - 3, 4 * random(), 6 * random() - 3));
      else if (dice < 0.065) lab.physics.gravity = lab.physics.gravity === 0 ? DEFAULT_GRAVITY : 0;
      else if (dice < 0.07 && ids.length < 12) {
        const before = settled();
        lab.drop("cube", flavour!);
        all = settled();
        expect(all).toBeGreaterThan(before);
      } else if (dice < 0.08) {
        const jellies = () => [...new Set(Array.from(lab.pieces.values(), ({ jelly }) => jelly))].sort().join(), before = jellies();
        for (let n = 40 * random(); n > 0; n--) {
          lab.rewind((random() < 0.8 ? 1 : -1) * FRAME * 2 * random());
          scene.after();
        }
        lab.resume();
        // Snapshots hold whole numbers, so a little changes.
        const now = settled();
        if (jellies() === before) expect(now, `rewind in frame ${i}`).toBeCloseTo(all, 2.5);
        all = now;
      }
      scene.frame();
      if (i % 50 === 0) expect(settled(), `frame ${i}`).toBeCloseTo(all, 3);
    }
    expect(settled()).toBeCloseTo(all, 3);
    expect(liquids.isAway).toBe(true);
  }, 120_000);
});
