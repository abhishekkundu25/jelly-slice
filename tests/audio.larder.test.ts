import { describe, expect, test, vi } from "vitest";
import { Larder, makeSound, RATE, type EventName, type Recipe } from "../src/audio/larder";
import { renderLoops, type Loops } from "../src/audio/loops";
import * as sounds from "../src/audio/sounds";
import { createPhysics } from "../src/physics";
import { Helper } from "../src/worker/helper";
import { Partner, type Line } from "../src/worker/partner";

function seeded(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

/** The sounds as the synth made them itself before there was a larder. */
const DIRECT: Record<EventName, (random: () => number, amount: number, size: number) => Float32Array> = {
  impact: (random, amount, size) => sounds.impactSound(RATE, random, amount, size),
  poke: (random, amount) => sounds.pokeSound(RATE, random, amount),
  release: (random, amount) => sounds.releaseSound(RATE, random, amount),
  tear: (random, amount) => sounds.tearSound(RATE, random, amount),
  part: (random, amount) => sounds.partSound(RATE, random, amount),
  smash: (random, amount) => sounds.smashSound(RATE, random, amount),
  resume: (random) => sounds.resumeSound(RATE, random),
  gulp: (random, amount) => sounds.gulpSound(RATE, random, amount),
  plop: (random) => sounds.plopSound(RATE, random),
  gush: (random) => sounds.gushSound(RATE, random),
  gravity: (random, amount) => sounds.gravitySound(RATE, random, amount > 0),
  tick: (random) => sounds.tickSound(RATE, random),
};

function workshop(random: () => number) {
  const line: Line & { run(): void } = {
    onReport: null,
    send: (order) => helper.take(structuredClone(order)),
    run: () => { while (helper.work()); },
  };
  const helper = new Helper((report) => line.onReport?.(structuredClone(report)), random);
  const larder = new Larder();
  new Partner(createPhysics(), line).supply(larder);
  return { larder, line };
}

test("the worker makes the sounds that never end", () => {
  let got: Loops | null = null;
  const line: Line = { onReport: null, send: (order) => helper.take(structuredClone(order)) };
  const helper = new Helper((report) => line.onReport?.(structuredClone(report)), seeded(9));
  expect(new Partner(createPhysics(), line).makeLoops((loops) => (got = loops))).toBe(true);
  while (helper.work());
  expect(got).toEqual(renderLoops(seeded(9)));
  expect(new Partner(createPhysics(), null).makeLoops(() => {})).toBe(false);
});

describe("the larder", () => {
  test.each(Object.keys(DIRECT) as EventName[])("%s from the worker has the samples it had before", (name) => {
    for (const [amount, size] of [[1, 1], [0, 0.4], [0.37, 0.05]] as const) {
      const recipe: Recipe = { name, amount, size };
      expect(makeSound(recipe, seeded(77))).toEqual(DIRECT[name](seeded(77), amount, size));
      const got: Float32Array[] = [];
      const helper = new Helper((report) => report.kind === "sound" && got.push(report.samples), seeded(77));
      helper.take({ kind: "sound", recipe, urgent: true });
      helper.work();
      expect(got).toEqual([DIRECT[name](seeded(77), amount, size)]);
    }
  });

  test("gives nothing before it is there, and every sound only once", () => {
    const { larder, line } = workshop(seeded(5));
    const smash: Recipe = { name: "smash", amount: 1, size: 0 }, part: Recipe = { name: "part", amount: 0.3, size: 0 };
    expect(larder.take(smash)).toBeNull();
    line.run();
    const first = larder.take(smash)!;
    expect(first.length).toBeGreaterThan(1000);
    expect(larder.take(smash)).toBeNull();
    line.run();
    expect(larder.take(smash)).not.toEqual(first);

    larder.expect(part);
    line.run();
    expect(larder.take(part)).not.toBeNull();
    line.run();
    expect(larder.take(part)).toBeNull();
  });

  test("hands over a sound that nobody foresaw when it has been made", () => {
    const { larder, line } = workshop(seeded(5));
    const impact: Recipe = { name: "impact", amount: 0.5, size: 0.3 };
    const got: Float32Array[] = [];
    expect(larder.request(impact, (samples) => got.push(samples))).toBe(true);
    expect(larder.request(impact, (samples) => got.push(samples))).toBe(true);
    expect(got).toHaveLength(0);
    line.run();
    expect(got).toHaveLength(2);
    expect(got[0]).not.toEqual(got[1]);
    larder.expect(impact);
    line.run();
    larder.request(impact, (samples) => got.push(samples));
    expect(got).toHaveLength(3);
  });

  test("gives up on somebody who does not deliver", () => {
    vi.useFakeTimers();
    const larder = new Larder();
    larder.open(() => {});
    const impact: Recipe = { name: "impact", amount: 0.5, size: 0.3 };
    expect(larder.request(impact, () => {})).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(larder.request(impact, () => {})).toBe(false);
    vi.useRealTimers();
  });

  test("stays small", () => {
    const { larder, line } = workshop(seeded(9));
    for (let i = 0; i < 40; i++) larder.expect({ name: "impact", amount: 1, size: i / 40 });
    line.run();
    console.info(`${(larder.bytes / 1024).toFixed(0)} KB`);
    expect(larder.bytes).toBeLessThan(2 * 2 ** 20);
  });

  test("makes nothing without somebody who takes orders", () => {
    const larder = new Larder();
    larder.expect({ name: "part", amount: 1, size: 0 });
    expect(larder.take({ name: "part", amount: 1, size: 0 })).toBeNull();
    expect(larder.bytes).toBe(0);
  });
});
