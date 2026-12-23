import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { Governor } from "../src/app/governor.ts";
import { Lab } from "../src/app/lab.ts";
import { View } from "../src/app/view.ts";
import { FINEST, HEAVY, particleOf, type Level } from "../src/liquid/loose.ts";
import { LEVELS, Thermostat } from "../src/liquid/thermostat.ts";
import { FLAVOURS, LIQUIDS } from "../src/render/index.ts";

const FRAME = 1 / 60;
/** The liquid in a cube. */
const VOLUME = 0.555, RADIUS = 0.55;

/** A thermostat on a device on which so many particles take so long, after its hidden pour. */
function after(ms: number, count = 512): Thermostat {
  const thermostat = new Thermostat();
  while (thermostat.tries) thermostat.tryOut(ms, count);
  return thermostat;
}

/** A second of a real pour at so many milliseconds for a thousand particles. */
function pour(thermostat: Thermostat, price: number, dt = FRAME): void {
  const count = VOLUME / (HEAVY * particleOf(thermostat.level)), late = Math.max(1, dt / FRAME);
  for (let i = 0; i < 60; i++) {
    thermostat.solved((0.6 * late * price * count) / 1000, count, dt);
    thermostat.drew((0.4 * price * count) / 1000);
  }
}

describe("the thermostat", () => {
  test("leaves everything as it is until it knows something, and on a fast machine", () => {
    expect(new Thermostat().choose(VOLUME, RADIUS)).toBe(FINEST);
    expect(after(0.6).choose(VOLUME, RADIUS)).toBe(FINEST);
    // Three jellies at once.
    expect(after(0.6).choose(3 * VOLUME, RADIUS)).toBe(FINEST);
  });

  test("makes particles larger the slower a device is, and smaller ones for less liquid", () => {
    const scales = [0.6, 2, 2.4, 5].map((ms) => after(ms).choose(VOLUME, RADIUS).scale);
    expect(scales).toEqual([1, 1.6, 1.8, 2]);
    expect(after(2.6).choose(0.2 * VOLUME, RADIUS)).toBe(FINEST);
  });

  test("keeps particles small in a pocket that is not deep", () => {
    expect(after(10).choose(0.26, 0.15).scale).toBe(1.3);
    expect(after(10).choose(0.26, 0.05)).toBe(FINEST);
  });

  test("knows as much from a clock that tells only whole milliseconds", () => {
    const thermostat = new Thermostat();
    for (let i = 0, t = 0; thermostat.tries; i++, t += 16.67) thermostat.tryOut(Math.floor(t + 1.3) - Math.floor(t), 512);
    expect(thermostat.price).toBeGreaterThan(4);
    expect(thermostat.price).toBeLessThan(6.5);
  });

  test("trusts a phone less than a computer before its first cut", () => {
    const [computer, phone] = [false, true].map((isTouched) => {
      const thermostat = new Thermostat(isTouched);
      while (thermostat.tries) thermostat.tryOut(1, 512);
      return thermostat.choose(VOLUME, RADIUS);
    });
    expect(computer).toBe(FINEST);
    expect(phone!.scale).toBeGreaterThan(1);
  });

  test("gives up the smallest particles for a small reason only after a real pour", () => {
    const thermostat = after(1);
    expect(thermostat.choose(VOLUME, RADIUS)).toBe(FINEST);
    for (let i = 0; i < 3; i++) pour(thermostat, 4.4);
    expect(thermostat.choose(VOLUME, RADIUS).scale).toBe(1.3);
  });

  test("is not misled when the machine is busy with something else for a moment", () => {
    const thermostat = new Thermostat();
    for (let i = 0; thermostat.tries; i++) thermostat.tryOut(i > 12 && i < 25 ? 2 : 0.3, 512);
    expect(thermostat.choose(VOLUME, RADIUS)).toBe(FINEST);
  });

  test("is corrected by a real pour, and does not go to and fro", () => {
    const thermostat = after(0.6);
    thermostat.choose(VOLUME, RADIUS);
    pour(thermostat, 11);
    const slow = thermostat.choose(VOLUME, RADIUS);
    expect(slow.scale).toBeGreaterThan(1.3);
    for (let i = 0; i < 6; i++) {
      pour(thermostat, i % 2 ? 11.5 : 10.5);
      expect(thermostat.choose(VOLUME, RADIUS)).toBe(slow);
    }
    for (let i = 0; i < 6; i++) pour(thermostat, 1.5);
    expect(thermostat.choose(VOLUME, RADIUS)).toBe(FINEST);
  });

  test("does not blame a late frame for the steps that it has to make up for", () => {
    const thermostat = after(0.6);
    pour(thermostat, 2.5, 2 * FRAME);
    expect(thermostat.choose(VOLUME, RADIUS)).toBe(FINEST);
  });

  test("keeps the picture as it is while liquid is what makes frames late", () => {
    const thermostat = after(0.6), governor = new Governor(), blamed = new Governor();
    thermostat.choose(VOLUME, RADIUS);
    for (let i = 0; i < 100; i++) {
      thermostat.solved(20, 3000, 0.04);
      thermostat.drew(8);
      governor.watch(0.04, thermostat.isOver);
      blamed.watch(0.04);
    }
    expect(governor.quality).toBe("high");
    expect(blamed.quality).not.toBe("high");
    // With the largest particles nothing is left but a simpler picture.
    thermostat.fixed = LEVELS.at(-1)!;
    thermostat.choose(VOLUME, RADIUS);
    expect(thermostat.isOver).toBe(false);
  });
});

function filled(level: Level, liquid = 0): Lab {
  const silent = new Proxy({}, { get: () => () => {} }) as never;
  const canvas = { clientWidth: 1440, clientHeight: 900, getBoundingClientRect: () => ({ left: 0, bottom: 900 }) } as HTMLCanvasElement;
  const lab = new Lab(silent, silent, new View(new THREE.PerspectiveCamera(28, 1.6, 0.1, 100), canvas));
  Object.assign(lab.physics.material, { firmness: 0.415, damping: 0.247 });
  lab.liquids.thermostat = Object.assign(new Thermostat(), { fixed: level });
  lab.fill(LIQUIDS[liquid]!);
  lab.reset("cube", FLAVOURS[0]!);
  run(lab, 1);
  return lab;
}

function run(lab: Lab, seconds: number): void {
  for (let i = 0; i < Math.round(seconds / FRAME); i++) lab.step(FRAME, false);
}

/** Cuts a jelly in the middle and pulls the halves away from each other. */
function halve(lab: Lab): void {
  lab.cut([...lab.pieces.keys()][0]!, { origin: [0, 0.6, 0], normal: [1, 0, 0], roughness: 0, seed: 1 }, false);
  for (let i = 0; i < 12; i++) {
    for (const id of lab.pieces.keys()) lab.push(id, new THREE.Vector3(0.45 * Math.sign(lab.centre(id).x), 0, 0));
    lab.step(FRAME, false);
  }
}

describe.each(LEVELS)("particles $scale times as large", (level) => {
  test.each([0, 1, 2])("pour out liquid %i as the smallest do, and lose none", (liquid) => {
    const [fine, lab] = [filled(FINEST, liquid), filled(level, liquid)], all = lab.liquids.volume;
    let most = 0;
    for (const one of [fine, lab]) halve(one);
    for (let i = 0; i < 150; i++) {
      run(lab, FRAME);
      most = Math.max(most, lab.liquids.loose.count);
    }
    run(fine, 2.5);
    expect(lab.liquids.loose.level).toBe(level);
    expect(most).toBeGreaterThan(0);
    expect(most * level.scale ** 3).toBeLessThan(1.6 * (all / (HEAVY * particleOf(FINEST))));
    expect(lab.liquids.volume).toBeCloseTo(all, 5);
    expect(Math.abs(lab.liquids.puddle.volume - fine.liquids.puddle.volume)).toBeLessThan(0.15 * all);
  });

  test("come back from a snapshot as they were", () => {
    const lab = filled(level), { liquids } = lab;
    halve(lab);
    const shot = liquids.save(), { count, total } = liquids.loose, place = liquids.loose.place.slice(0, 3 * count);
    expect(count).toBeGreaterThan(100);
    liquids.clear();
    liquids.loose.refine(level === FINEST ? LEVELS[2]! : FINEST);
    liquids.load(shot, [...lab.pieces.values()].map(({ state }) => state));
    expect(liquids.loose.level).toBe(level);
    expect(liquids.loose.count).toBe(count);
    expect(liquids.loose.total / total).toBeCloseTo(1, 3);
    place.forEach((p, i) => expect(Math.abs(liquids.loose.place[i]! - p)).toBeLessThan(1e-3));
  });
});

test("time runs back past a change of the size, and on from there", () => {
  const lab = filled(LEVELS[2]!), { liquids } = lab, all = liquids.volume;
  halve(lab);
  run(lab, 0.5);
  expect(liquids.loose.level).toBe(LEVELS[2]);
  while (liquids.loose.count > 0) run(lab, 1);
  liquids.thermostat!.fixed = FINEST;
  run(lab, 0.1);
  expect(liquids.loose.level).toBe(FINEST);
  while (liquids.loose.count < 300 && lab.rewind(FRAME) > 0);
  expect(liquids.loose.level).toBe(LEVELS[2]);
  expect(liquids.volume).toBeCloseTo(all, 3);
  lab.resume();
  run(lab, 1);
  expect(liquids.volume).toBeCloseTo(all, 3);
});

test("an opening waits when there may be no more particles", () => {
  const lab = filled({ ...LEVELS[3]!, most: 300 }), { liquids } = lab, all = liquids.volume;
  halve(lab);
  run(lab, 1);
  expect(liquids.loose.count).toBeGreaterThan(0);
  expect(liquids.volume).toBeCloseTo(all, 5);
});
