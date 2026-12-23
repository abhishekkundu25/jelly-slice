import { describe, expect, test } from "vitest";
import { Beat } from "../src/app/beat.ts";
import { FIRST } from "../src/core/first.ts";
import type { CutPlane, MouldId } from "../src/core/types.ts";
import { createFilled, createMould, cutBody, deformSurface } from "../src/geometry/index.ts";
import { createPhysics, SUBSTEP, type Movable } from "../src/physics/index.ts";
import { Helper } from "../src/worker/helper.ts";
import type { Order, Report } from "../src/worker/messages.ts";
import { Partner, type Line } from "../src/worker/partner.ts";

function randomOf(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

/** A line to a helper on the same thread that gets time only when `run` is called. */
class SlowLine implements Line {
  onReport: Line["onReport"] = null;
  private readonly orders: Order[] = [];
  private readonly reports: Report[] = [];
  private readonly helper = new Helper((report, transfer) => this.reports.push(structuredClone(report, { transfer })));

  send(order: Order, transfer: ArrayBuffer[]): void {
    this.orders.push(structuredClone(order, { transfer }));
  }

  /** Lets the helper do `parts` parts of work, and delivers what it has reported. */
  run(parts: number): void {
    for (const order of this.orders.splice(0)) this.helper.take(order);
    for (let i = 0; i < parts && this.helper.work(); i++);
    for (const report of this.reports.splice(0)) this.onReport?.(report);
  }
}

const bits = (list: Float32Array) => Buffer.from(list.buffer, list.byteOffset, list.byteLength);
function expectSame(a: Movable, b: Movable, when: string): void {
  expect([...b.bodies.keys()], when).toEqual([...a.bodies.keys()]);
  for (const [id, one] of a.bodies) {
    const other = b.bodies.get(id)!;
    expect(bits(one.position).equals(bits(other.position)), `position of ${id}, ${when}`).toBe(true);
    expect(bits(one.velocity).equals(bits(other.velocity)), `velocity of ${id}, ${when}`).toBe(true);
  }
}

/** Plays the same random game in a world alone and in one with a partner whose helper gets `speed` parts of work per frame. */
function play(seed: number, frames: number, speed: (random: () => number) => number, create = createMould): Partner["tally"] {
  const random = randomOf(seed * 7919), moods = randomOf(seed * 104729);
  const moulds: MouldId[] = ["pudding", "star", "bear", "ring", "heart"];
  const alone = createPhysics(), helped = createPhysics();
  const line = new SlowLine();
  const partner = new Partner(helped, line);
  const both = (act: (world: Movable) => void) => [alone, helped].forEach(act);
  both((w) => void w.addBody(create(moulds[seed % 5]!), [0, 0.3, 0]));
  let grab = 0;
  let coming: CutPlane | null = null;
  let promised = false;
  for (let f = 0; f < frames; f++) {
    const when = `seed ${seed}, frame ${f}`;
    if (coming) {
      const plane = coming;
      const ids = [...alone.bodies.keys()].slice(0, promised ? 1 : 3);
      const welded = f % 3 === 0 && !promised;
      for (const id of ids) {
        const expected = cutBody(alone.bodies.get(id)!, plane), result = partner.cut(helped.bodies.get(id)!, plane);
        expect(result === null, when).toBe(expected === null);
        if (!expected || !result) continue;
        expect(result.welds, when).toEqual(expected.welds);
        alone.splitBody(id, expected, welded);
        helped.splitBody(id, result, welded);
        partner.hasSplit(welded);
      }
      coming = null;
    }
    const dice = random();
    if (dice < 0.012) both((w) => w.bodies.size < 9 && void w.addBody(create(moulds[(seed + f) % 5]!), [0.2, 2.5, 0.1]));
    else if (dice < 0.05) both((w) => w.blast([0.1, 0.1, 0], 1.5, 6));
    else if (dice < 0.06 && !grab) both((w) => void (grab = w.grab([...w.bodies.keys()][0]!, [0, 1, 0], 0.4)));
    else if (dice < 0.065) both((w) => void (w.material.firmness = 0.2 + 5 * dice));
    else if (dice < 0.07) both((w) => void w.bodies.values().next().value!.velocity.fill(1.5));
    else if (dice < 0.074) both((w) => w.bodies.size > 2 && w.removeBody([...w.bodies.keys()][1]!));
    if (grab) both((w) => w.moveGrab(grab, [0.02 * (f % 40), 1.2, 0]));
    if (grab && dice > 0.95) {
      both((w) => w.releaseGrab(grab));
      grab = 0;
    }
    if (f % 5 === 0) both((w) => void w.releaseWelds(() => true));
    const count = random() < 0.05 ? 11 : 12;
    both((w) => w.step(count * SUBSTEP));
    expect(helped.drainImpacts(), when).toEqual(alone.drainImpacts());
    expect(helped.drainTears(), when).toEqual(alone.drainTears());
    expectSame(alone, helped, when);
    for (const body of helped.bodies.values()) {
      const skin = partner.skinOf(body);
      if (!skin) continue;
      const own = { position: new Float32Array(skin.position.length), normal: new Float32Array(skin.normal.length) };
      deformSurface(body.shape, body.position, own);
      expect(bits(own.position).equals(bits(skin.position)) && bits(own.normal).equals(bits(skin.normal)), `skin of ${body.id}, ${when}`).toBe(true);
    }
    promised = false;
    const chance = random();
    if (chance > 0.97) {
      both((w) => w.blast([0, 0.3, 0], 1.6, 4));
      partner.promise(null);
    } else if (chance < 0.07 && helped.bodies.size < 14) {
      promised = chance > 0.03;
      const plane = (coming = { origin: [0, 0.4, 0], normal: [Math.cos(f), 0, Math.sin(f)], roughness: f % 2 ? 0.07 : 0, seed: f });
      if (promised) partner.promise({ state: helped.bodies.values().next().value!, plane });
      else for (const body of [...helped.bodies.values()].slice(0, 3)) partner.expectCut(body, plane);
    }
    partner.prepare(count);
    line.run(speed(moods));
  }
  return partner.tally;
}

describe("the jelly does not depend on the worker", () => {
  test("which is fast", () => {
    const tally = play(1, 500, () => 9);
    expect(tally.step).toBeGreaterThan(200);
    expect(tally.lateStep).toBe(0);
    expect(tally.cut).toBeGreaterThan(5);
  }, 60_000);

  test("which is sometimes late", () => {
    const tally = play(2, 500, (random) => Math.floor(3 * random()));
    expect(tally.step).toBeGreaterThan(50);
    expect(tally.lateStep).toBeGreaterThan(10);
    expect(tally.cut).toBeGreaterThan(1);
  }, 60_000);

  test("which never answers", () => {
    const tally = play(3, 250, () => 0);
    expect(tally.step + tally.cut).toBe(0);
    expect(tally.lateCut).toBeGreaterThan(0);
  }, 60_000);
});

test("nor does filled jelly", () => {
  const tally = play(4, 400, () => 9, createFilled);
  expect(tally.step).toBeGreaterThan(150);
  expect(tally.cut).toBeGreaterThan(3);
}, 60_000);

describe("the beat", () => {
  const total = (times: number[]) => {
    const beat = new Beat();
    return times.map((dt) => beat.next(dt));
  };

  test("is even while frames keep their pace", () => {
    expect(new Set(total(Array.from({ length: 600 }, (_, i) => (i % 3 ? 0.0167 : 0.0166)))).size).toBeLessThanOrEqual(2);
    expect(new Set(total(Array.from({ length: 50 }, (_, i) => (i % 3 ? 0.0167 : 0.0166))))).toEqual(new Set([12]));
    expect(new Set(total(Array.from({ length: 200 }, () => 1 / 120)))).toEqual(new Set([6]));
  });

  test("never runs more than two substeps ahead or behind", () => {
    const random = randomOf(5);
    const beat = new Beat();
    let time = 0, done = 0;
    for (let i = 0; i < 5000; i++) {
      const dt = random() < 0.05 ? 1 / 30 : (0.18 + random()) / 90;
      time += dt;
      done += beat.next(dt);
      expect(Math.abs(time / SUBSTEP - done)).toBeLessThanOrEqual(2.01);
    }
  });
});

test("the page waits for the first jelly only if the worker has been loaded, and gets it once", async () => {
  let loaded = () => {};
  const line = Object.assign(new SlowLine(), { awake: new Promise<void>((done) => (loaded = done)) });
  const partner = new Partner(createPhysics(), line);
  await partner.waitForFirst();
  loaded();
  await line.awake;
  let here = false;
  const waiting = partner.waitForFirst().then(() => (here = true));
  await Promise.resolve();
  expect(here).toBe(false);
  let moulds = 0;
  const receive = line.onReport!;
  line.onReport = (report) => (report.kind === "mould" && moulds++, receive(report));
  partner.prepareMoulds([FIRST.mould, FIRST.mould]);
  line.run(5);
  await waiting;
  expect(moulds).toBe(1);
});
