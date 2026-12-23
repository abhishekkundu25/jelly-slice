import { describe, expect, test } from "vitest";
import { deformSurface as deformReference } from "../bench/reference/deform.ts";
import { createPhysics as createReference } from "../bench/reference/physics/index.ts";
import type { Physics, ToolCollider, Vec3 } from "../src/core/types.ts";
import { createMould, createNugget, cutBody, deformSurface } from "../src/geometry/index.ts";
import { createPhysics } from "../src/physics/index.ts";

type State = Record<"x" | "v" | "creep" | "tableGrip" | "tableLoad" | "tableAnchor" | "stretch" | "nodeStretch", Float64Array>;

function stateOf(physics: Physics): State {
  return (physics as unknown as { pool: State }).pool;
}

/** Index of the first number whose bits differ, or -1. */
function firstDifference(a: Float64Array, b: Float64Array): number {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

function randomOf(seed: number): (low: number, high: number) => number {
  let state = seed;
  return (low, high) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return low + ((high - low) * state) / 2 ** 32;
  };
}

/** One random input. Both worlds get the same, so everything must be decided before `physics` is touched. */
function act(random: (low: number, high: number) => number): (physics: Physics) => unknown {
  const pick = Math.floor(random(0, 13));
  const spot: Vec3 = [random(-0.8, 0.8), random(0, 1.2), random(-0.8, 0.8)];
  const push: Vec3 = [random(-8, 8), random(-4, 10), random(-8, 8)];
  const which = random(0, 1);
  const seed = Math.floor(random(0, 1e6));
  const chosen = (p: Physics) => [...p.bodies.values()][Math.floor(which * p.bodies.size)];
  const angle = random(0, Math.PI);
  const normal: Vec3 = which < 0.3 ? [0, 1, 0] : [Math.cos(angle), 0, Math.sin(angle)];
  const axes = { axisX: [Math.cos(angle), 0, -Math.sin(angle)], axisY: [0, 1, 0], axisZ: [Math.sin(angle), 0, Math.cos(angle)] } as const;
  const sphere: ToolCollider = { type: "sphere", center: spot, velocity: which < 0.5 ? [0, 0, 0] : push, radius: 0.3 };
  const slab: ToolCollider = { type: "slab", center: spot, velocity: which < 0.5 ? [0, -1, 0] : [0, 0, 0], ...axes, halfExtents: [0.5, 0.04, 0.4] };
  const cut = (roughness: number, welded: boolean) => (p: Physics) => {
    const body = chosen(p);
    const result = body && p.bodies.size < 12 && cutBody(body, { origin: [spot[0] / 3, spot[1], spot[2] / 3], normal, roughness, seed });
    if (result) p.splitBody(body.id, result, welded);
  };
  switch (pick) {
    case 0: return (p) => p.impulse(spot, 1.2, push);
    case 1: return (p) => p.blast(spot, 1.5, 9);
    case 2: return (p) => chosen(p) && p.grab(chosen(p).id, spot, 0.4);
    case 3: return (p) => [1, 2, 3, 4, 5].forEach((id) => p.moveGrab(id, [2 * spot[0], 2 * spot[1], 2 * spot[2]]));
    case 4: return (p) => [1, 2, 3, 4, 5].forEach((id) => p.releaseGrab(id));
    case 5: return (p) => void (p.tools = [sphere]);
    case 6: return (p) => void (p.tools = which < 0.4 ? [] : [slab, sphere]);
    case 7: return cut(0, false);
    case 8: return cut(which < 0.5 ? 0.03 : 0, true);
    case 9: return (p) => p.releaseWelds((_x, y) => y > spot[1]);
    case 10: return (p) => p.bodies.size < 12 && p.addBody(which < 0.5 ? createNugget(0.3) : createMould("star"), [spot[0], 1.5, spot[2]], push);
    case 11: return (p) => {
      p.gravity = which < 0.2 ? 0 : 100;
      p.material.firmness = which;
      p.material.damping = angle / Math.PI;
    };
    default: return (p) => {
      if (which < 0.3) p.restore([...p.bodies.values()]);
      else if (which < 0.6 && p.bodies.size > 2) p.removeBody(chosen(p).id);
      else if (chosen(p)) chosen(p).velocity[0] += push[0];
    };
  }
}

describe("the compiled solver", () => {
  test.each(Array.from({ length: 12 }, (_, i) => i + 1))("matches the reference to the last bit in random play %i", (seed) => {
    const random = randomOf(seed * 7919);
    const worlds = [createReference(), createPhysics()];
    const moulds = ["pudding", "cube", "ring", "heart", "star", "dome", "bear"] as const;
    for (const p of worlds) p.addBody(createMould(moulds[seed % 7]), [0, 0.1, 0]);
    for (let frame = 0; frame < 240; frame++) {
      if (frame % 6 === 5) worlds.forEach(act(random));
      for (const p of worlds) p.step(frame % 50 === 0 ? 1 / 30 : 1 / 60);
      const [a, b] = worlds.map(stateOf);
      for (const name of ["x", "v", "creep", "tableGrip", "tableLoad", "tableAnchor", "stretch", "nodeStretch"] as const) {
        const at = firstDifference(a[name], b[name]);
        if (at >= 0) expect.fail(`${name}[${at}] of ${a[name].length} differs in frame ${frame}: ${a[name][at]} and ${b[name][at]}`);
      }
      expect(worlds[1].drainImpacts()).toEqual(worlds[0].drainImpacts());
      expect(worlds[1].drainTears()).toEqual(worlds[0].drainTears());
    }
    expect([...worlds[1].bodies.keys()]).toEqual([...worlds[0].bodies.keys()]);
  });
});

describe("deformSurface", () => {
  test.each(["pudding", "bear"] as const)("follows the reference within 1e-6 units on a cut %s", (id) => {
    const whole = createMould(id);
    const cut = cutBody(
      { id: 1, shape: whole, position: whole.lattice.nodeRest, velocity: whole.lattice.nodeRest },
      { origin: [0.05, 0.5, 0], normal: [0.6, 0, 0.8], roughness: 0.03, seed: 3 },
    )!;
    for (const shape of [whole, ...cut.pieces.map((piece) => piece.shape)]) {
      const nodes = shape.lattice.nodeRest.map((p, i) => 1.1 * p + 0.05 * Math.sin(1.7 * i));
      const size = shape.surface.rest.length;
      const [a, b] = [deformReference, deformSurface].map((deform) => {
        const out = { position: new Float32Array(size), normal: new Float32Array(size) };
        deform(shape, nodes, out);
        return out;
      });
      const worst = (p: Float32Array, q: Float32Array) => p.reduce((most, value, i) => Math.max(most, Math.abs(value - q[i])), 0);
      expect(worst(a.position, b.position)).toBeLessThan(1e-6);
      expect(worst(a.normal, b.normal)).toBeLessThan(1e-6);
    }
  });
});
