import { expect, it } from "vitest";
import { makeBank, rate } from "./tuning";

const bank = makeBank(1234567);

function rms(a: Float32Array, start: number, end: number) {
  let power = 0;
  for (let i = start; i < end; i++) power += a[i] ** 2;
  return Math.sqrt(power / (end - start));
}

it("makes finite peak-normalized voices without clicks at the ends", () => {
  for (const [name, versions] of Object.entries(bank)) {
    for (const samples of versions) {
      const peak = samples.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
      expect(peak, name).toBeCloseTo(1, 5);
      if (name === "air") continue;
      expect(Math.abs(samples[0]), name).toBeLessThan(0.001);
      expect(Math.abs(samples.at(-1)!), name).toBeLessThan(0.001);
    }
  }
});

it("gives every cut an immediate attack and a brief tail", () => {
  for (const skin of [bank.plain, bank.honey, bank.cherry, bank.raspberry]) {
    for (const samples of skin) {
      expect(rms(samples, 0, rate * 0.003)).toBeGreaterThan(0.06);
      expect(rms(samples, rate * 0.2, samples.length)).toBeLessThan(0.015);
    }
  }
});

it("varies the tear and makes the same variants from the same seed", () => {
  const heads = (a: Float32Array[]) => a.map(s => Array.from(s.slice(0, 96)));
  expect(heads(bank.honey)).toEqual(heads(makeBank(1234567).honey));
  expect(new Set(bank.cherry.map(s => s[48])).size).toBe(bank.cherry.length);
});
