// Usage: node bench/research/propagator/frozen-contact.ts
// The experiment of frozen-remainder.ts with the real foot: table, friction and wet film as in the reference. The linear
// part is the Jacobian of a whole substep at rest, contacts included. Loads, anchors and grip belong to the remainder and
// move only when it is evaluated.
import { TAU } from "./clamped.ts";
import { weights } from "./frozen-remainder.ts";
import { awake, type Stand, stand } from "./reduced.ts";
import { type Body, FRAME, gap, type Kick, kick, load, only } from "./world.ts";
import { solveCells } from "../../reference/physics/elasticity.ts";
import type { MouldId } from "../../../src/core/types.ts";

const FRAMES = 140, SECOND = 70;

interface Inside {
  updateMotion(span: number): void;
  substep(remaining: number): void;
  contacts: { solve(dt: number, ahead: number): void; detect(bodies: Body[], tools: readonly unknown[], span: number, ahead: number): void };
}

function build({ world, start }: Stand) {
  const inside = world as unknown as Inside, { pool, list } = world;
  const n = start.x.length, size = 2 * n + start.creep.length;
  const put = (u: Float64Array, scale: number) => {
    for (let i = 0; i < n; i++) {
      pool.x[i] = start.x[i] + scale * u[i];
      pool.v[i] = start.v[i] + (scale * u[n + i]) / TAU;
    }
    for (let i = 0; i < start.creep.length; i++) pool.creep[i] = start.creep[i] + scale * u[2 * n + i];
  };
  const read = () => {
    const out = new Float64Array(size);
    for (let i = 0; i < n; i++) {
      out[i] = pool.x[i] - start.x[i];
      out[n + i] = (pool.v[i] - start.v[i]) * TAU;
    }
    for (let i = 0; i < start.creep.length; i++) out[2 * n + i] = pool.creep[i] - start.creep[i];
    return out;
  };
  const memory = { load: start.load.slice(), anchor: start.anchor.slice(), grip: start.grip.slice() };
  const reset = () => {
    memory.load.set(start.load);
    memory.anchor.set(start.anchor);
    memory.grip.set(start.grip);
  };
  const search = (u: Float64Array) => {
    put(u, 1);
    inside.updateMotion(FRAME);
    inside.contacts.detect(list, [], FRAME, FRAME);
  };
  const full = (u: Float64Array): Float64Array => {
    put(u, 1);
    pool.tableLoad.set(memory.load);
    pool.tableAnchor.set(memory.anchor);
    pool.tableGrip.set(memory.grip);
    inside.substep(TAU);
    memory.load.set(pool.tableLoad);
    memory.anchor.set(pool.tableAnchor);
    memory.grip.set(pool.tableGrip);
    return read();
  };
  const linear = (u: Float64Array): Float64Array => {
    let most = 1e-30;
    for (const value of u) most = Math.max(most, Math.abs(value));
    const h = 1e-6 / most;
    const side = (scale: number) => {
      put(u, scale);
      pool.tableLoad.set(start.load);
      pool.tableAnchor.set(start.anchor);
      pool.tableGrip.set(start.grip);
      inside.substep(TAU);
      return read();
    };
    const plus = side(h), minus = side(-h);
    return plus.map((value, i) => (value - minus[i]) / (2 * h));
  };
  // The same substep in two halves: prediction and cells first, then the contacts.
  const body = only(world), { x, prev, v, invMass } = pool;
  const cells = (u: Float64Array, scale: number): Float64Array => {
    put(u, scale);
    prev.set(x);
    for (let o = 0; o < x.length; o++) if (invMass[(o / 3) | 0] > 0) x[o] += (v[o] - (o % 3 === 1 ? world.gravity * TAU : 0)) * TAU;
    solveCells(pool, 0, body.cellCount, body.shape.lattice.cellSize, world.stiffness, TAU);
    for (let o = 0; o < x.length; o++) v[o] = (x[o] - prev[o]) / TAU;
    return read();
  };
  const rest = cells(new Float64Array(size), 1);
  const elastic = (u: Float64Array) => cells(u, 1);
  /** Affine part of the cells alone. */
  const elasticLinear = (u: Float64Array): Float64Array => {
    let most = 1e-30;
    for (const value of u) most = Math.max(most, Math.abs(value));
    const h = 1e-5 / most;
    const plus = cells(u, h), minus = cells(u, -h);
    return plus.map((value, i) => rest[i] + (value - minus[i]) / (2 * h));
  };
  /** Contacts after the cells, from the state u before the substep and the state w that the cells made of it. */
  const touch = (u: Float64Array, w: Float64Array): Float64Array => {
    put(w, 1);
    for (let i = 0; i < n; i++) prev[i] = start.x[i] + u[i];
    pool.tableLoad.set(memory.load);
    pool.tableAnchor.set(memory.anchor);
    pool.tableGrip.set(memory.grip);
    inside.contacts.solve(TAU, 0);
    memory.load.set(pool.tableLoad);
    memory.anchor.set(pool.tableAnchor);
    memory.grip.set(pool.tableGrip);
    for (let o = 0; o < x.length; o++) v[o] = (x[o] - prev[o]) / TAU;
    return read();
  };
  return { read, search, full, linear, reset, n, elastic, elasticLinear, touch };
}

const table: { [name: string]: { [method: string]: string } } = {};
for (const id of ["pudding", "dome"] as MouldId[]) {
  const on = stand(id), { world, start } = on;
  for (const speed of [1, 9]) {
    const push: Kick = { center: [0, 1.4, 0], radius: 1.6, velocity: [speed, 0, speed / 3] };
    load(world, start);
    const truth: Float64Array[] = [];
    for (let f = 0; f < FRAMES; f++) {
      if (f === 0 || f === SECOND) kick(world, push);
      awake(world);
      truth.push(world.pool.x.map((value, i) => value - start.x[i]));
    }
    load(world, start);
    awake(world);
    const { read, search, full, linear, reset, n, elastic, elasticLinear, touch } = build(on);
    load(world, start);
    kick(world, push);
    const first = read();
    const play = (frame: (u: Float64Array) => Float64Array): string => {
      reset();
      only(world).asleep = false;
      let u: Float64Array = first.slice(), worst = 0;
      for (let f = 0; f < FRAMES; f++) {
        if (f === SECOND) for (let i = n; i < 2 * n; i++) u[i] += first[i];
        search(u);
        u = frame(u);
        const e = gap(u.subarray(0, n), truth[f]);
        if (!(e < 5)) return "unstable";
        worst = Math.max(worst, e);
      }
      return worst.toFixed(4);
    };
    const line: { [method: string]: string } = { "largest motion": Math.max(...truth.map((p) => gap(p, new Float64Array(n)))).toFixed(4) };
    line["all twelve substeps"] = play((u) => {
      for (let j = 0; j < 12; j++) u = full(u);
      return u;
    });
    line["linear only"] = play((u) => {
      for (let j = 0; j < 12; j++) u = linear(u);
      return u;
    });
    for (const [count, order] of [[1, 1], [2, 1], [3, 1], [3, 2], [4, 1], [4, 2], [6, 1], [6, 2]]) {
      const spacing = 12 / count;
      let past: Float64Array[] = [];
      line[`${count} per frame, order ${order}`] = play((u) => {
        for (let j = 0; j < 12; j++) {
          const au = linear(u);
          if (j % spacing === 0) past = [full(u).map((value, i) => value - au[i]), ...past].slice(0, order);
          const w = weights(past.length, spacing, j % spacing);
          for (let i = 0; i < au.length; i++) for (let k = 0; k < past.length; k++) au[i] += w[k] * past[k][i];
          u = au;
          if (!(Math.abs(u[1]) < 1e3)) break;
        }
        return u;
      });
    }
    for (const [count, order] of [[1, 1], [2, 1], [2, 2], [3, 1], [3, 2], [3, 3], [4, 3], [6, 3]]) {
      const spacing = 12 / count;
      let past: Float64Array[] = [];
      line[`contacts every substep, cells ${count}, order ${order}`] = play((u) => {
        for (let j = 0; j < 12; j++) {
          const w = elasticLinear(u);
          if (j % spacing === 0) past = [elastic(u).map((value, i) => value - w[i]), ...past].slice(0, order);
          const share = weights(past.length, spacing, j % spacing);
          for (let i = 0; i < w.length; i++) for (let k = 0; k < past.length; k++) w[i] += share[k] * past[k][i];
          u = touch(u, w);
          if (!(Math.abs(u[1]) < 1e3)) break;
        }
        return u;
      });
    }
    table[`${id}, kick ${speed}`] = line;
  }
}
console.log("Largest node error against the reference over two kicks, real foot");
const names = Object.keys(Object.values(table)[0]);
console.table(Object.fromEntries(names.map((name) => [name, Object.fromEntries(Object.entries(table).map(([k, line]) => [k, line[name]]))])));
