import { expect, test } from "vitest";
import { Governor } from "../src/app/governor";

const QUALITIES = ["high", "medium", "low"] as const;
type Quality = (typeof QUALITIES)[number];

interface Machine {
  /** Milliseconds that a frame takes to draw at each quality, and the script, at a time in seconds. */
  readonly draw: (quality: Quality, time: number) => number;
  readonly script?: number;
  /** Milliseconds between two pictures of the screen. */
  readonly screen?: number;
}

/** Lets the governor run a machine that shows every frame at the next picture of the screen after it is ready. */
function run({ draw, script = 3, screen = 1000 / 60 }: Machine, seconds: number) {
  const governor = new Governor<Quality>(QUALITIES);
  const changes: { at: number; to: Quality }[] = [];
  const spent = { high: 0, medium: 0, low: 0 };
  let late = 0;
  for (let time = 0; time < seconds; ) {
    const frame = (Math.ceil(Math.max(draw(governor.quality, time), script) / screen - 1e-6) * screen) / 1000;
    time += frame;
    spent[governor.quality] += frame;
    if (frame > 1 / 48) late += frame;
    if (governor.watch(frame)) changes.push({ at: time, to: governor.quality });
  }
  return { changes, spent, late, last: governor.quality };
}

const COST: Record<Quality, number> = { high: 1, medium: 0.6, low: 0.42 };
const needing = (high: number) => (quality: Quality) => high * COST[quality];

test("a fast machine keeps the best quality", () => {
  expect(run({ draw: needing(9) }, 600).changes).toEqual([]);
  expect(run({ draw: needing(7), screen: 1000 / 120 }, 600).changes).toEqual([]);
});

test("a slow machine gets the quality it can draw, and a better one is tried less and less often", () => {
  for (const [high, best] of [[24, "medium"], [36, "low"]] as const) {
    const { changes, spent, late } = run({ draw: needing(high) }, 600);
    expect(spent[best]).toBeGreaterThan(580);
    expect(late).toBeLessThan(12);
    expect(changes.length).toBeLessThan(12);
    const tries = changes.filter(({ to }, i) => i > 0 && COST[to] > COST[changes[i - 1]!.to]);
    for (let i = 2; i < tries.length; i++) expect(tries[i]!.at - tries[i - 1]!.at).toBeGreaterThan(1.9 * (tries[i - 1]!.at - tries[i - 2]!.at));
  }
});

test("the best quality comes back after something else has kept the machine busy", () => {
  const { spent, last } = run({ draw: (quality, time) => (time > 20 && time < 25 ? 40 : 9) * COST[quality] }, 300);
  expect(last).toBe("high");
  expect(spent.high).toBeGreaterThan(200);
});

test("the quality is not lowered for a browser that shows 30 pictures per second, nor for slow physics", () => {
  for (const machine of [{ draw: needing(9), screen: 1000 / 30 }, { draw: needing(9), script: 28 }]) {
    const { spent, last } = run(machine, 600);
    expect(last).toBe("high");
    expect(spent.high).toBeGreaterThan(560);
  }
});

test("a machine too slow for any quality keeps the simplest picture", () => {
  expect(run({ draw: needing(100) }, 300).last).toBe("low");
});

test("in the game a jerky picture gets simpler within a second, by two steps if it is far off", () => {
  const governor = new Governor([0, 1, 2, 3, 4], 0.6, 1);
  let time = 0;
  while (governor.quality === 1) time += governor.watch(1 / 20) ? 0 : 1 / 20;
  expect(governor.quality).toBe(3);
  // It lets the first two seconds pass, in which the page still has other things to do.
  expect(time).toBeLessThan(2 + 1);
});
