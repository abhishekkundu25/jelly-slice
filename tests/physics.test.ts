import { describe, expect, test } from "vitest";
import { buildJelly, cylinder, roundedBox, splitJelly, type TestJelly } from "../dev/physics.shapes.ts";
import type { BodyState, Physics, TearEvent, ToolCollider, Vec3 } from "../src/core/types.ts";
import { createPhysics } from "../src/physics/index.ts";

const FRAME = 1 / 60;
const box = buildJelly(roundedBox(2, 1.3, 2, 0.2), [2, 1.3, 2], 0.2);
const small = buildJelly(roundedBox(0.8, 0.6, 0.8, 0.1), [0.8, 0.6, 0.8], 0.2);

function run(physics: Physics, seconds: number, each?: (time: number) => void): void {
  for (let i = 0; i < Math.round(seconds / FRAME); i++) {
    each?.(i * FRAME);
    physics.step(FRAME);
  }
}

function surface(body: BodyState): Float64Array {
  const { cell, uvw } = body.shape.embedding;
  const out = new Float64Array(3 * cell.length);
  for (let v = 0; v < cell.length; v++) {
    for (let k = 0; k < 8; k++) {
      const node = body.shape.lattice.cells[8 * cell[v] + k];
      const weight = [0, 1, 2].reduce((w, a) => w * ((k >> a) & 1 ? uvw[3 * v + a] : 1 - uvw[3 * v + a]), 1);
      for (let a = 0; a < 3; a++) out[3 * v + a] += weight * body.position[3 * node + a];
    }
  }
  return out;
}

function volume(body: BodyState): number {
  const p = surface(body);
  const { indices } = body.shape.surface;
  let sum = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [3 * indices[t], 3 * indices[t + 1], 3 * indices[t + 2]];
    sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return sum / 6;
}

function extent(body: BodyState, axis: number): [low: number, high: number] {
  const p = surface(body);
  let low = Infinity, high = -Infinity;
  for (let i = axis; i < p.length; i += 3) {
    low = Math.min(low, p[i]);
    high = Math.max(high, p[i]);
  }
  return [low, high];
}

function nodeMass(body: BodyState): Float64Array {
  const { lattice } = body.shape;
  const mass = new Float64Array(lattice.nodeRest.length / 3);
  lattice.cells.forEach((node, i) => (mass[node] += (Math.max(0.05, lattice.fill[i >> 3]) * lattice.cellSize ** 3) / 8));
  return mass;
}

function momentum(body: BodyState): number[] {
  const sum = [0, 0, 0];
  nodeMass(body).forEach((m, i) => sum.forEach((_, a) => (sum[a] += m * body.velocity[3 * i + a])));
  return sum;
}

function kineticEnergy(body: BodyState): number {
  let sum = 0;
  nodeMass(body).forEach((m, i) => (sum += (m / 2) * (body.velocity[3 * i] ** 2 + body.velocity[3 * i + 1] ** 2 + body.velocity[3 * i + 2] ** 2)));
  return sum;
}

function allFinite(physics: Physics): boolean {
  return [...physics.bodies.values()].every((b) => b.position.every(Number.isFinite) && b.velocity.every(Number.isFinite));
}

describe("rest", () => {
  test("settles on the table, sags a little and becomes truly still", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0.5, 0]);
    run(physics, 5);
    const before = body.position.slice();
    const [low, high] = extent(body, 1);
    expect(Math.abs(low)).toBeLessThan(0.005);
    expect(high).toBeGreaterThan(1.15);
    expect(high).toBeLessThan(1.29);
    run(physics, 5);
    expect(body.position).toEqual(before);
    expect(body.velocity.every((v) => v === 0)).toBe(true);
  });

  test("a partly filled lattice still rests with its visible surface on the table", () => {
    const physics = createPhysics();
    const raised = buildJelly((x, y, z) => box.solid(x, y - 0.07, z), [2, 1.6, 2], 0.2);
    const body = physics.addBody(raised.shape, [0, 0.2, 0]);
    run(physics, 4);
    expect(Math.abs(extent(body, 1)[0])).toBeLessThan(0.005);
  });

  test("wakes when poked after falling asleep", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 5);
    physics.impulse([-1, 1.2, 0], 0.8, [10, 0, 0]);
    run(physics, 0.1);
    expect(Math.max(...body.velocity)).toBeGreaterThan(0.2);
  });
});

describe("material", () => {
  test("keeps its volume and bulges sideways when pressed flat", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 2);
    const volumeBefore = volume(body);
    const widthBefore = extent(body, 0)[1] - extent(body, 0)[0];
    const plate = (y: number, speed: number): ToolCollider => ({
      type: "slab", center: [0, y, 0], velocity: [0, speed, 0], axisX: [1, 0, 0], axisY: [0, 1, 0], axisZ: [0, 0, 1], halfExtents: [2, 0.05, 2],
    });
    run(physics, 1.5, (t) => (physics.tools = [plate(Math.max(0.95, 1.4 - t), t < 0.45 ? -1 : 0)]));
    const p = surface(body);
    const underPlate = [...p.keys()].filter((i) => i % 3 === 1 && Math.hypot(p[i - 1], p[i + 1]) < 0.9).map((i) => p[i]);
    expect(Math.max(...underPlate)).toBeLessThan(0.91);
    expect(Math.abs(volume(body) / volumeBefore - 1)).toBeLessThan(0.05);
    expect(extent(body, 0)[1] - extent(body, 0)[0]).toBeGreaterThan(widthBefore * 1.12);
  });

  test("sways at 3 to 5 Hz and dies out within one to two and a half seconds", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 4);
    const top = [...body.shape.lattice.nodeRest.keys()].filter((i) => i % 3 === 1 && body.shape.lattice.nodeRest[i] > 1.05).map((i) => (i - 1) / 3);
    const sway = () => top.reduce((sum, i) => sum + body.position[3 * i], 0) / top.length;
    const start = sway();
    physics.impulse([0, 1.3, 0], 1.3, [4, 0, 0]);
    const track: number[] = [];
    for (let i = 0; i < 600; i++) {
      physics.step(1 / 240);
      track.push(sway() - start);
    }
    const crossings = track.flatMap((x, i) => (i > 0 && x > 0 !== track[i - 1] > 0 ? [i / 240] : [])).slice(0, 5);
    const frequency = (crossings.length - 1) / 2 / (crossings.at(-1)! - crossings[0]);
    expect(frequency).toBeGreaterThan(2.9);
    expect(frequency).toBeLessThan(5);
    const peak = (from: number, to: number) => Math.max(...track.slice(from * 240, to * 240).map(Math.abs));
    expect(peak(0.5, 0.9)).toBeGreaterThan(0.15 * peak(0, 0.3));
    expect(peak(2.1, 2.5)).toBeLessThan(0.08 * peak(0, 0.3));
  });

  test("firmness and damping act live", () => {
    const heightAt = (firmness: number) => {
      const physics = createPhysics();
      const body = physics.addBody(box.shape, [0, 0, 0]);
      run(physics, 1);
      physics.material.firmness = firmness;
      run(physics, 3);
      return extent(body, 1)[1];
    };
    expect(heightAt(0)).toBeLessThan(heightAt(1) - 0.1);
    const energyAt = (damping: number) => {
      const physics = createPhysics();
      const body = physics.addBody(box.shape, [0, 0, 0]);
      run(physics, 2);
      physics.material.damping = damping;
      physics.impulse([0, 1.3, 0], 1.3, [6, 0, 0]);
      let energy = 0;
      run(physics, 1, () => (energy += kineticEnergy(body)));
      return energy;
    };
    expect(energyAt(1)).toBeLessThan(0.4 * energyAt(0));
  });

  test("conserves momentum in free flight while its energy decays", () => {
    const physics = createPhysics();
    physics.gravity = 0;
    const body = physics.addBody(box.shape, [0, 4, 0], [1, 0.5, -0.5]);
    physics.impulse([-1, 5, 0], 0.9, [12, 3, 0]);
    physics.step(FRAME);
    const before = momentum(body);
    const samples: number[] = [];
    run(physics, 1.5, () => samples.push(kineticEnergy(body)));
    momentum(body).forEach((p, a) => expect(p).toBeCloseTo(before[a], 2));
    const mean = (from: number) => samples.slice(from, from + 20).reduce((a, b) => a + b) / 20;
    expect(mean(20)).toBeLessThan(mean(0));
    expect(mean(70)).toBeLessThan(mean(20));
  });

  test("recovers from being turned inside out", () => {
    const physics = createPhysics();
    physics.gravity = 0;
    const flipped = physics.addBody(small.shape, [0, 3, 0]);
    // Implodes the body past its own centre.
    physics.blast([0, 3.3, 0], 2, -45);
    run(physics, 4);
    expect(allFinite(physics)).toBe(true);
    expect(volume(flipped) / small.shape.volume).toBeGreaterThan(0.95);
    expect(volume(flipped) / small.shape.volume).toBeLessThan(1.05);
  });
});

describe("several bodies", () => {
  test("a small piece rests on a large one without sinking in", () => {
    const physics = createPhysics();
    const base = physics.addBody(box.shape, [0, 0, 0]);
    const top = physics.addBody(small.shape, [0, 1.6, 0]);
    run(physics, 5);
    const gap = extent(top, 1)[0] - 1.3;
    expect(gap).toBeGreaterThan(-0.25);
    const p = surface(top);
    const under = physics.raycast([0, 5, 0], [0, -1, 0])!;
    expect(under.bodyId).toBe(top.id);
    const centreBottom = Math.min(...[...p.keys()].filter((i) => i % 3 === 1 && Math.hypot(p[i - 1], p[i + 1]) < 0.15).map((i) => p[i]));
    physics.removeBody(top.id);
    const surfaceBelow = physics.raycast([0, 5, 0], [0, -1, 0])!;
    expect(surfaceBelow.bodyId).toBe(base.id);
    expect(Math.abs(centreBottom - surfaceBelow.point[1])).toBeLessThan(0.02);
  });

  test("a small piece that has stuck to the table slides when pushed", () => {
    const physics = createPhysics();
    const piece = physics.addBody(small.shape, [0, 0, 0]);
    run(physics, 3);
    const [start] = extent(piece, 0);
    for (let i = 0; i < piece.velocity.length; i += 3) piece.velocity[i] += 5;
    run(physics, 1);
    const [pushed] = extent(piece, 0);
    expect(pushed - start).toBeGreaterThan(0.1);
    run(physics, 2, (t) => {
      const x = pushed - 0.3 + 0.5 * Math.min(1.5, t);
      physics.tools = [{ type: "sphere", center: [x, 0.3, 0], velocity: [t < 1.5 ? 0.5 : 0, 0, 0], radius: 0.22 }];
    });
    expect(extent(piece, 0)[0] - pushed).toBeGreaterThan(0.4);
    expect(extent(piece, 1)[0]).toBeLessThan(0.02);
  });

  test("a supported piece falls when its support is removed", () => {
    const physics = createPhysics();
    const base = physics.addBody(box.shape, [0, 0, 0]);
    const top = physics.addBody(small.shape, [0, 1.35, 0]);
    run(physics, 6);
    physics.removeBody(base.id);
    run(physics, 2);
    expect(Math.abs(extent(top, 1)[0])).toBeLessThan(0.01);
  });

  test("resting jelly feels a neighbour land", () => {
    const physics = createPhysics();
    const resting = physics.addBody(box.shape, [-1.6, 0, 0]);
    run(physics, 4);
    physics.addBody(box.shape, [1.6, 1.5, 0]);
    let fastest = 0;
    run(physics, 1, () => (fastest = Math.max(fastest, ...resting.velocity)));
    expect(fastest).toBeGreaterThan(0.15);
    expect(physics.drainImpacts().filter((i) => i.against === "table")).not.toHaveLength(0);
  });
});

function cutBody(physics: Physics, body: BodyState, jelly: TestJelly, normal: Vec3, offset: number, welded: boolean) {
  const { result, jellies } = splitJelly(jelly, normal, offset);
  return { pieces: physics.splitBody(body.id, result, welded), jellies, result };
}

describe("cuts and welds", () => {
  test("splitting moves nothing", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0.4, 0], [1, 0, 0]);
    run(physics, 0.3);
    const position = body.position.slice(), velocity = body.velocity.slice();
    const { pieces, result } = cutBody(physics, body, box, [1, 0, 0], 0.07, true);
    expect(physics.bodies.has(body.id)).toBe(false);
    expect(physics.weldCount).toBe(result.welds.length);
    pieces.forEach((piece, i) => {
      result.pieces[i].sourceNode.forEach((source, node) => {
        for (let a = 0; a < 3; a++) {
          expect(piece.position[3 * node + a]).toBe(position[3 * source + a]);
          expect(piece.velocity[3 * node + a]).toBe(velocity[3 * source + a]);
        }
      });
    });
  });

  test("a welded body moves like an uncut one", () => {
    const whole = createPhysics(), welded = createPhysics();
    const reference = whole.addBody(box.shape, [0, 0, 0]);
    const source = welded.addBody(box.shape, [0, 0, 0]);
    run(whole, 1);
    run(welded, 1);
    const { pieces, result, jellies } = cutBody(welded, source, box, [1, 0, 0], 0.07, true);
    const second = cutBody(welded, pieces[0], jellies[0], [0, 0, 1], 0.13, true);
    const maps = [
      { body: pieces[1], source: (n: number) => result.pieces[1].sourceNode[n] },
      ...second.pieces.map((body, i) => ({ body, source: (n: number) => result.pieces[0].sourceNode[second.result.pieces[i].sourceNode[n]] })),
    ];
    for (const physics of [whole, welded]) physics.impulse([0, 1.3, 0], 1.3, [5, 0, 2]);
    let worst = 0;
    run(whole, 0.8, () => {
      welded.step(FRAME);
      whole.step(0);
    });
    for (const { body, source: from } of maps) {
      for (let n = 0; n < body.position.length / 3; n++) {
        for (let a = 0; a < 3; a++) worst = Math.max(worst, Math.abs(body.position[3 * n + a] - reference.position[3 * from(n) + a]));
      }
    }
    expect(worst).toBeLessThan(0.02);
    expect(welded.weldCount).toBeGreaterThan(0);
  });

  test("releasing welds separates only that region, calmly", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 4);
    const { pieces, result } = cutBody(physics, body, box, [1, 0, 0], 0.07, true);
    const total = physics.weldCount;
    const broken = physics.releaseWelds((_x, y) => y > 0.7);
    expect(broken).toBeGreaterThan(0);
    expect(physics.weldCount).toBe(total - broken);
    expect(total).toBe(result.welds.length);
    let fastest = 0;
    run(physics, 0.25, () => pieces.forEach((p) => (fastest = Math.max(fastest, ...p.velocity.map(Math.abs)))));
    expect(fastest).toBeLessThan(1.5);
    physics.releaseWelds(() => true);
    expect(physics.weldCount).toBe(0);
  });

  test("freshly separated faces do not pop apart", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 5);
    const { pieces } = cutBody(physics, body, box, [1, 0, 0], 0.07, false);
    let fastest = 0;
    run(physics, 0.1, () => pieces.forEach((p) => (fastest = Math.max(fastest, ...p.velocity.map(Math.abs)))));
    expect(fastest).toBeLessThan(1.2);
    expect(extent(pieces[0], 0)[0]).toBeGreaterThan(0.03);
  });

  test("a grab follows the held piece through a cut", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 1);
    const hit = physics.raycast([5, 0.9, 0], [-1, 0, 0])!;
    const grab = physics.grab(hit.bodyId, hit.point, 0.4);
    const { pieces } = cutBody(physics, body, box, [1, 0, 0], 0.07, false);
    physics.moveGrab(grab, [hit.point[0] + 2, 2, 0]);
    run(physics, 1);
    expect(extent(pieces[0], 0)[0]).toBeGreaterThan(1.2);
    expect(extent(pieces[1], 0)[0]).toBeGreaterThan(-1.3);
    physics.releaseGrab(grab);
  });

  test("a half-cut body can be pulled apart", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 1);
    const { pieces } = cutBody(physics, body, box, [1, 0, 0], 0.07, true);
    physics.releaseWelds((_x, y) => y > 0.45);
    const right = physics.raycast([5, 0.9, 0], [-1, 0, 0])!, left = physics.raycast([-5, 0.9, 0], [1, 0, 0])!;
    const grabs = [physics.grab(right.bodyId, right.point, 0.6), physics.grab(left.bodyId, left.point, 0.6)];
    run(physics, 1.5, (t) => {
      physics.moveGrab(grabs[0], [right.point[0] + 1.5 * t, 0.9, 0]);
      physics.moveGrab(grabs[1], [left.point[0] - 1.5 * t, 0.9, 0]);
    });
    expect(physics.weldCount).toBe(0);
    expect(extent(pieces[0], 0)[0]).toBeGreaterThan(extent(pieces[1], 0)[1]);
  });
});

describe("tears", () => {
  const drainWhile = (physics: Physics, seconds: number, each?: (t: number) => void) => {
    const tears: TearEvent[] = [];
    run(physics, seconds, (t) => {
      each?.(t);
      tears.push(...physics.drainTears());
    });
    return tears;
  };

  test("a drop from 1.5 units and a quick poke do not tear", () => {
    const physics = createPhysics();
    physics.addBody(box.shape, [0, 1.5, 0]);
    expect(drainWhile(physics, 3)).toEqual([]);
    const poke = drainWhile(physics, 1, (t) => {
      physics.tools = t < 0.3 ? [{ type: "sphere", center: [-1.4 + 4 * t, 1, 0], velocity: [4, 0, 0], radius: 0.22 }] : [];
    });
    expect(poke).toEqual([]);
  });

  test("a gentle lift by the top does not tear, pulling it apart does", () => {
    const physics = createPhysics();
    const body = physics.addBody(box.shape, [0, 0, 0]);
    run(physics, 1);
    const top = physics.raycast([0, 5, 0], [0, -1, 0])!;
    const lift = physics.grab(top.bodyId, top.point, 0.45);
    expect(drainWhile(physics, 2, (t) => physics.moveGrab(lift, [0, top.point[1] + Math.min(1, t), 0]))).toEqual([]);
    expect(extent(body, 1)[0]).toBeGreaterThan(0.3);
    expect(extent(body, 1)[1] - extent(body, 1)[0]).toBeGreaterThan(1.4);
    physics.releaseGrab(lift);
    run(physics, 2);

    const right = physics.raycast([5, 0.7, 0], [-1, 0, 0])!, left = physics.raycast([-5, 0.7, 0], [1, 0, 0])!;
    const grabs = [physics.grab(right.bodyId, right.point, 0.5), physics.grab(left.bodyId, left.point, 0.5)];
    const tears = drainWhile(physics, 1.2, (t) => {
      physics.moveGrab(grabs[0], [right.point[0] + 2 * t, 0.7, 0]);
      physics.moveGrab(grabs[1], [left.point[0] - 2 * t, 0.7, 0]);
    });
    expect(tears.length).toBeGreaterThan(0);
    expect(tears.length).toBeLessThan(5);
    expect(Math.abs(tears[0].direction[0])).toBeGreaterThan(0.8);
    expect(tears[0].stretch).toBeGreaterThan(physics.material.tearStretch);
  });
});

describe("queries", () => {
  test("raycast hits the deformed surface", () => {
    const physics = createPhysics();
    const tub = buildJelly(cylinder(1, 1.3, 0.2), [2, 1.3, 2], 0.2);
    const body = physics.addBody(tub.shape, [0, 0, 0]);
    run(physics, 2);
    const hit = physics.raycast([0.1, 4, 0.1], [0, -2, 0])!;
    expect(hit.bodyId).toBe(body.id);
    expect(hit.normal[1]).toBeGreaterThan(0.95);
    expect(hit.point[1]).toBeCloseTo(extent(body, 1)[1], 1);
    expect(hit.distance).toBeCloseTo(4 - hit.point[1], 5);
    expect(physics.raycast([3, 4, 0], [0, -1, 0])).toBeNull();
  });

  test("unknown ids and broken numbers are ignored", () => {
    const physics = createPhysics();
    const body = physics.addBody(small.shape, [NaN, 1, Infinity]);
    physics.moveGrab(99, [0, 0, 0]);
    physics.releaseGrab(99);
    physics.removeBody(99);
    physics.grab(99, [0, 0, 0], 1);
    const grab = physics.grab(body.id, [0, 1.3, 0], 0.3);
    physics.moveGrab(grab, [NaN, 0, 0]);
    physics.impulse([0, 1, 0], 1, [NaN, 0, 0]);
    physics.blast([NaN, 1, 0], 1, 5);
    physics.tools = [{ type: "sphere", center: [0, NaN, 0], velocity: [0, 0, 0], radius: 1 }];
    physics.gravity = NaN;
    physics.material.firmness = NaN;
    for (const dt of [NaN, -1, 0, Infinity, 5]) physics.step(dt);
    run(physics, 0.2);
    expect(allFinite(physics)).toBe(true);
    expect(volume(body) / small.shape.volume).toBeCloseTo(1, 1);
  });
});

test("ten thousand steps of random abuse lose nothing", () => {
  let seed = 7;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const spread = (size: number) => (random() - 0.5) * 2 * size;
  const point = (): Vec3 => [spread(4), random() * 3, spread(4)];
  const brick = buildJelly(roundedBox(1, 0.8, 1, 0.15), [1, 0.8, 1], 0.25);
  const physics = createPhysics();
  const jellies = new Map<number, TestJelly>();
  const pieces = () => [...physics.bodies.values()];
  for (const x of [-1, 0.2, 1.4]) jellies.set(physics.addBody(brick.shape, [x, 1, 0]).id, brick);
  let grab = 0;
  for (let i = 0; i < 10_000; i++) {
    const dice = random();
    if (dice < 0.02) physics.blast(point(), 1 + 2 * random(), 60 * random());
    else if (dice < 0.04) physics.impulse(point(), 2, [spread(60), spread(60), spread(60)]);
    else if (dice < 0.06) {
      physics.releaseGrab(grab);
      const body = pieces()[Math.floor(random() * physics.bodies.size)];
      grab = physics.grab(body.id, [body.position[0], body.position[1], body.position[2]], 0.5);
    } else if (dice < 0.12) physics.moveGrab(grab, [spread(12), random() * 8, spread(12)]);
    else if (dice < 0.13) physics.releaseGrab(grab);
    else if (dice < 0.14) Object.assign(physics.material, { firmness: random(), damping: random() });
    else if (dice < 0.143 && physics.bodies.size < 14) {
      const body = pieces()[Math.floor(random() * physics.bodies.size)];
      const axis = Math.floor(random() * 3);
      const { result, jellies: halves } = splitJelly(jellies.get(body.id)!, [Number(axis === 0), Number(axis === 1), Number(axis === 2)], axis === 1 ? 0.4 : spread(0.2));
      if (result.pieces.every((p) => p.shape.surface.indices.length > 0)) {
        physics.splitBody(body.id, result, random() < 0.5).forEach((piece, k) => jellies.set(piece.id, halves[k]));
      }
    } else if (dice < 0.15) physics.releaseWelds((x) => x > spread(2));
    if (random() < 0.3) {
      physics.tools = random() < 0.5 ? [] : [
        { type: "sphere", center: point(), velocity: [spread(30), spread(30), spread(30)], radius: 0.1 + random() },
        { type: "slab", center: point(), velocity: [spread(30), 0, 0], axisX: [1, 0, 0], axisY: [0, 1, 0], axisZ: [0, 0, 1], halfExtents: [0.02, 1, 1] },
      ];
    }
    physics.step(random() < 0.02 ? 3 * random() : FRAME);
    if (i % 100 === 0) expect(allFinite(physics)).toBe(true);
  }
  physics.tools = [];
  physics.releaseGrab(grab);
  Object.assign(physics.material, { firmness: 0.4, damping: 0.3 });
  physics.releaseWelds(() => true);
  run(physics, 10);
  for (const body of pieces()) {
    const [x, y, z] = [0, 1, 2].map((a) => extent(body, a));
    expect(Math.hypot((x[0] + x[1]) / 2, (z[0] + z[1]) / 2)).toBeLessThan(7);
    expect(y[0]).toBeGreaterThan(-0.02);
    expect(y[1]).toBeLessThan(3);
    expect(volume(body) / body.shape.volume).toBeGreaterThan(0.85);
    expect(volume(body) / body.shape.volume).toBeLessThan(1.15);
  }
}, 180_000);
