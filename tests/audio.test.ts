import { describe, expect, it } from "vitest";
import * as sounds from "../src/audio/sounds";

const RATE = 24000;

function seeded(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

const oneShots: Record<string, (random: () => number, amount: number) => Float32Array> = {
  impact: (random, amount) => sounds.impactSound(RATE, random, amount, amount),
  poke: (random, amount) => sounds.pokeSound(RATE, random, amount),
  release: (random, amount) => sounds.releaseSound(RATE, random, amount),
  tear: (random, amount) => sounds.tearSound(RATE, random, amount),
  part: (random, amount) => sounds.partSound(RATE, random, amount),
  smash: (random, amount) => sounds.smashSound(RATE, random, amount),
  resume: (random) => sounds.resumeSound(RATE, random),
  gulp: (random, amount) => sounds.gulpSound(RATE, random, amount),
  plop: (random) => sounds.plopSound(RATE, random),
  gush: (random) => sounds.gushSound(RATE, random),
  gravity: (random, amount) => sounds.gravitySound(RATE, random, amount > 0.5),
  tick: (random) => sounds.tickSound(RATE, random),
};

const largest = (samples: Float32Array) => samples.reduce((most, v) => Math.max(most, Math.abs(v)), 0);

describe("one-shot sounds", () => {
  for (const [name, render] of Object.entries(oneShots)) {
    it(`${name} stays in range and starts and ends in silence`, () => {
      for (const amount of [0, 0.3, 1]) {
        for (let seed = 1; seed <= 5; seed++) {
          const samples = render(seeded(seed * 7919), amount);
          expect(samples.every(Number.isFinite)).toBe(true);
          expect(largest(samples)).toBeCloseTo(1, 3);
          expect(Math.abs(samples[0]!)).toBeLessThan(0.01);
          expect(Math.abs(samples.at(-1)!)).toBeLessThan(0.001);
        }
      }
    });
  }
});

describe("loops", () => {
  it.each([
    ["squish", sounds.squishLoop], ["slice", sounds.sliceLoop], ["wobble", sounds.wobbleLoop],
    ["shimmer", sounds.shimmerLoop], ["rumble", sounds.rumbleLoop], ["growl", sounds.growlLoop], ["motor", sounds.motorLoop],
  ])(
    "%s joins its end to its start without a click",
    (_, render) => {
      const samples = render(RATE, seeded(4242));
      const step = samples.map((v, i) => (i === 0 ? 0 : v - samples[i - 1]!));
      expect(Math.abs(samples[0]! - samples.at(-1)!)).toBeLessThanOrEqual(largest(step));
    },
  );
});
