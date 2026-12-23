import { describe, expect, it } from "vitest";
import type { MouldId } from "../src/core/types.ts";
import { createMould } from "../src/geometry/index.ts";
import { CELL_LANES, CONTACT_LANES, createPlan, MOST_POINTS, STARTS } from "../src/gpu/plan.ts";

/** One thing that a substep does to a node: it starts it, or solves a cell or group. */
interface Touch { readonly tick: number; readonly substep: number; readonly order: number }

const plans = (["pudding", "ring", "bear"] as MouldId[]).map((mould) => ({ mould, plan: createPlan(createMould(mould), { lying: [[0, 0, -1]] }) }));
const stances = plans.flatMap(({ mould, plan }) => plan.stances.map((stance, i) => ({ mould, i, stance, body: plan.body })));

it.each(plans)("ends with a stance of the $mould that tests everything", ({ plan }) => {
  expect(plan.stances.at(-1)!.tests.every(Boolean)).toBe(true);
});

describe.each(stances)("stance $i of the $mould", ({ stance, body }) => {
  const { jobs, schedule: { period, span, tick, lane, startTick, startLane } } = stance;

  it("does the same to every node in the same order as the sequential solver", () => {
    const touches: Touch[][] = Array.from({ length: body.nodeCount }, () => []);
    for (let substep = 0; substep < 4; substep++) {
      startTick.forEach((t, node) => touches[node].push({ tick: t + substep * period, substep, order: -1 }));
      jobs.forEach(({ nodes }, order) => {
        for (const node of nodes) touches[node].push({ tick: tick[order] + substep * period, substep, order });
      });
    }
    for (const own of touches) {
      own.sort((a, b) => a.tick - b.tick);
      for (let i = 1; i < own.length; i++) {
        // Two in one tick would race.
        expect(own[i].tick).toBeGreaterThan(own[i - 1].tick);
        const sameSubstep = own[i].substep === own[i - 1].substep;
        expect(sameSubstep ? own[i].order > own[i - 1].order : own[i].substep === own[i - 1].substep + 1).toBe(true);
      }
    }
  });

  it("gives every thread at most one job at a time", () => {
    const taken = new Set<string>();
    const take = (kind: string, t: number, l: number, lanes: number) => {
      expect(l).toBeLessThan(lanes);
      const key = `${kind} ${t % period} ${l}`;
      expect(taken.has(key)).toBe(false);
      taken.add(key);
    };
    jobs.forEach(({ isContact }, j) => {
      take(isContact ? "contact" : "cell", tick[j], lane[j], isContact ? CONTACT_LANES : CELL_LANES);
      expect(tick[j]).toBeLessThan(span);
    });
    startTick.forEach((t, node) => take("start", t, startLane[node], STARTS * CONTACT_LANES));
  });

  it("covers every tested contact point once, in the order of the reference", () => {
    const tested = Array.from(stance.tests.keys()).filter((i) => stance.tests[i]);
    expect(stance.groups.flatMap(({ points }) => points)).toEqual(tested);
    for (const { points } of stance.groups) expect(points.length).toBeLessThanOrEqual(MOST_POINTS);
  });
});
