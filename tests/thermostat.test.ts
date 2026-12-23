import { describe, expect, test } from "vitest";
import { Governor } from "../src/app/governor.ts";
import { FINEST, HEAVY, particleOf } from "../src/liquid/loose.ts";
import { LEVELS, Thermostat } from "../src/liquid/thermostat.ts";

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
    const thermostat = after(0.6), order = ["high", "medium", "low"], governor = new Governor(order), blamed = new Governor(order);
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
