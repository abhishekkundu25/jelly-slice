import { describe, expect, test } from "vitest";
import type { CutPlane, MouldId } from "../src/core/types.ts";
import { createMould, cutBody } from "../src/geometry/index.ts";
import { createPhysics, SUBSTEP, type Foreseen, type Movable } from "../src/physics/index.ts";
import { HOLDOUT } from "../bench/holdout.ts";
import { FRAME, SCENARIOS } from "../bench/scenarios.ts";

interface Inside extends Movable {
  readonly pool: Record<"x" | "v" | "creep" | "stretch" | "tableAnchor" | "tableGrip" | "contactPoint", Float64Array>;
  readonly list: readonly { readonly asleep: boolean }[];
}

function randomOf(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** Steps of an untouched world worked out by another one, like the worker does it, `ahead` steps at a time. */
class Ahead {
  readonly other = createPhysics();
  private steps: { count: number; next: Foreseen }[] = [];
  private revision = -1;
  used = 0;
  readonly world: Movable;
  readonly ahead: number;

  constructor(world: Movable, ahead: number) {
    this.world = world;
    this.ahead = ahead;
    world.foresee = (count) => {
      const step = this.steps.shift();
      if (this.revision !== world.revision || step?.count !== count) {
        this.steps = [];
        return null;
      }
      this.used++;
      return step.next;
    };
  }

  /** Runs after a step of the world. */
  prepare(count: number): void {
    const { world, other } = this;
    if (this.steps.length > 0 || !world.untouched) return;
    this.revision = world.revision;
    other.gravity = world.gravity;
    Object.assign(other.material, world.material);
    other.follow([...world.bodies.values()], world.save());
    for (let i = 0; i < this.ahead; i++) {
      other.step(count * SUBSTEP);
      this.steps.push({ count, next: { ...other.save(), impacts: other.drainImpacts() } });
    }
  }
}

const NAMES = ["x", "v", "creep", "stretch", "tableAnchor", "tableGrip", "contactPoint"] as const;
function same(a: Movable, b: Movable): boolean {
  const [p, q] = [a, b] as Inside[] as [Inside, Inside];
  const equal = (one: ArrayLike<number>, two: ArrayLike<number>) => one.length === two.length && Array.prototype.every.call(one, (x: number, i: number) => Object.is(x, two[i]));
  return NAMES.every((name) => equal(p.pool[name], q.pool[name]))
    && p.list.every((body, i) => body.asleep === q.list[i]!.asleep)
    && [...a.bodies.values()].every((body, i) => {
      const other = [...b.bodies.values()][i]!;
      return equal(body.position, other.position) && equal(body.velocity, other.velocity);
    });
}

describe("a step worked out in another world equals one worked out here", () => {
  test.each([...SCENARIOS, ...HOLDOUT.filter((s) => s.name !== "fine pudding")].map((s) => [s.name, s] as const))("%s", (_, scenario) => {
    const plain = createPhysics(), fed = createPhysics();
    const ahead = new Ahead(fed, 4);
    for (const world of [plain, fed]) scenario.setUp(world);
    for (let f = 0; f < scenario.frames; f++) {
      const events = [plain, fed].map((world) => {
        scenario.act?.(world, f);
        world.step(FRAME);
        return [world.drainImpacts(), world.drainTears()];
      });
      ahead.prepare(12);
      expect(events[1], `events of frame ${f}`).toEqual(events[0]);
      expect(same(plain, fed), `frame ${f}`).toBe(true);
    }
    expect(ahead.used).toBeGreaterThan(20);
  });

  test("random play with cuts, kicks, grabs and uneven frames", () => {
    let used = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const random = randomOf(seed * 7919);
      const moulds: MouldId[] = ["pudding", "star", "bear", "ring", "heart"];
      const plain = createPhysics(), fed = createPhysics();
      const ahead = new Ahead(fed, 5);
      const both = (act: (world: Movable) => void) => [plain, fed].forEach(act);
      both((w) => void w.addBody(createMould(moulds[seed % 5]!), [0, 0.3, 0]));
      let grab = 0;
      for (let f = 0; f < 260; f++) {
        const dice = random();
        if (dice < 0.012) both((w) => w.bodies.size < 9 && void w.addBody(createMould(moulds[(seed + f) % 5]!), [0.2, 2.5, 0.1]));
        else if (dice < 0.03) {
          const plane: CutPlane = { origin: [0, 0.4, 0], normal: [Math.cos(f), 0, Math.sin(f)], roughness: f % 2 ? 0.07 : 0, seed: f };
          both((w) => {
            for (const body of [...w.bodies.values()].slice(0, 3)) {
              const result = cutBody(body, plane);
              if (result) w.splitBody(body.id, result, f % 3 === 0);
            }
          });
        } else if (dice < 0.05) both((w) => w.blast([0.1, 0.1, 0], 1.5, 6));
        else if (dice < 0.06 && !grab) both((w) => void (grab = w.grab([...w.bodies.keys()][0]!, [0, 1, 0], 0.4)));
        else if (dice < 0.065) both((w) => void (w.material.firmness = 0.2 + 0.5 * dice * 15));
        if (grab) both((w) => w.moveGrab(grab, [0.02 * (f % 40), 1.2, 0]));
        if (grab && dice > 0.95) {
          both((w) => w.releaseGrab(grab));
          grab = 0;
        }
        if (f % 5 === 0) both((w) => void w.releaseWelds(() => true));
        const count = random() < 0.1 ? 11 : 12;
        both((w) => w.step(count * SUBSTEP));
        ahead.prepare(12);
        const events = [plain, fed].map((w) => [w.drainImpacts(), w.drainTears()]);
        expect(events[1]).toEqual(events[0]);
        expect(same(plain, fed), `seed ${seed}, frame ${f}`).toBe(true);
      }
      used += ahead.used;
    }
    expect(used).toBeGreaterThan(200);
  }, 60_000);
});

test("a world that has just cut a body can take the place of the uncut one again", () => {
  const world = createPhysics(), other = createPhysics();
  const { id } = world.addBody(createMould("cube"), [0, 0.3, 0]);
  world.step(12 * SUBSTEP);
  other.follow([...world.bodies.values()], world.save());
  other.splitBody(id, cutBody(other.bodies.get(id)!, { origin: [0, 0.5, 0], normal: [1, 0, 0], roughness: 0, seed: 1 })!, false);
  // Nothing has laid out the two halves yet.
  other.follow([...world.bodies.values()], world.save());
  expect([...other.bodies.keys()]).toEqual([id]);
  for (const w of [world, other]) w.step(12 * SUBSTEP);
  expect(same(world, other)).toBe(true);
});
