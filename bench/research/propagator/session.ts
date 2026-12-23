// Usage: node bench/research/propagator/session.ts [mould ...]
// The reduced model at work: somebody keeps hitting a jelly. The real solver runs after every hit, hands over to the
// reduced model as soon as a gate opens, and takes the state back at the next hit.
import type { MouldId } from "../../../src/core/types.ts";
import { takeTurn } from "../../lock.ts";
import { calibrate, LIMIT, Pilot, score } from "./gate.ts";
import { awake, collect, DEFAULTS, Fast, randomKick, stand, train } from "./reduced.ts";
import { FRAME, gap, type Kick, kick, load, random } from "./world.ts";

const KICKS = 40;

const middle = (a: number[], q = 0.5) => a.slice().sort((p, r) => p - r)[Math.min(a.length - 1, Math.floor(q * a.length))];

const timings: (() => void)[] = [];
const table: { [name: string]: { [column: string]: string | number } } = {};
for (const id of (process.argv.length > 2 ? process.argv.slice(2) : ["pudding", "cube", "dome"]) as MouldId[]) {
  const on = stand(id), other = stand(id);
  const { world, start } = on;
  let clock = performance.now();
  const model = train(on, DEFAULTS, collect(on, DEFAULTS));
  const seconds = (performance.now() - clock) / 1000;
  const fast = new Fast(model);
  const gate = calibrate(on, fast), pilot = new Pilot(fast, start);

  const next = random(9001);
  const plan: { push: Kick; wait: number }[] = Array.from({ length: KICKS }, () => ({ push: randomKick(on, next, 10), wait: 20 + Math.floor(60 * next()) }));
  const placed = new Float32Array(start.x.length);

  const session = (check: boolean) => {
    load(world, start);
    load(other.world, other.start);
    const errors: number[] = [], jumps: number[] = [], late: number[] = [];
    let real = 0, total = 0;
    for (const { push, wait } of plan) {
      kick(world, push);
      if (check) kick(other.world, push);
      pilot.reset();
      let reduced = false, worst = 0, taken = 0;
      for (let f = 0; f < wait; f++) {
        total++;
        if (reduced) {
          fast.step();
          fast.place(placed);
        } else {
          real++;
          awake(world);
          const seen = pilot.see(world);
          if (seen && score(gate, seen) <= gate.threshold) {
            reduced = true;
            taken = f;
            fast.place(placed);
            jumps.push(seen.trial);
            late.push(f + 1);
          }
        }
        if (check) {
          awake(other.world);
          worst = Math.max(worst, gap(reduced ? placed : world.pool.x, other.world.pool.x));
        }
      }
      if (reduced) fast.write(world, start, (wait - 1 - taken) * FRAME);
      errors.push(worst);
    }
    return { errors, jumps, late, real, total };
  };
  const { errors, jumps, late, real, total } = session(true);

  table[id] = {
    nodes: start.x.length / 3, "training s": seconds.toFixed(0), "model MB": ((model.shapes.byteLength + model.step.byteLength + model.basis.data.byteLength) / 1e6).toFixed(1),
    "gate: calibration cases open": `${Math.round(100 * gate.open)}%`,
    "frames on the reduced model": `${Math.round((100 * (total - real)) / total)}%`, "real frames before hand-over, median": late.length ? middle(late) : "-",
    "median error, first 10 hits": middle(errors.slice(0, 10)).toFixed(4), "last 10 hits": middle(errors.slice(-10)).toFixed(4),
    "error after a hit: median": middle(errors).toFixed(4), p90: middle(errors, 0.9).toFixed(4), largest: Math.max(...errors).toFixed(4),
    "hits below 0.004": `${Math.round((100 * errors.filter((e) => e < LIMIT).length) / errors.length)}%`, "largest error of a passed trial": jumps.length ? Math.max(...jumps).toFixed(4) : "-",
  };
  // Timed after all training, so that the lock is held for seconds only.
  timings.push(() => {
    const time = (work: () => void) => {
      let least = Infinity;
      for (let i = 0; i < 4; i++) {
        clock = performance.now();
        work();
        least = Math.min(least, performance.now() - clock);
      }
      return least;
    };
    const mixed = time(() => void session(false)) / total;
    const pure = time(() => {
      load(world, start);
      for (const { push, wait } of plan) {
        kick(world, push);
        for (let f = 0; f < wait; f++) awake(world);
      }
    }) / total;
    const step = time(() => { for (let i = 0; i < 2000; i++) fast.step(); }) / 2000;
    fast.set(new Float64Array(fast.z.length).fill(0.01));
    const place = time(() => { for (let i = 0; i < 2000; i++) fast.place(placed); }) / 2000;
    Object.assign(table[id], { "reference ms/frame": pure.toFixed(3), "mixed ms/frame": mixed.toFixed(3), "reduced step ms": step.toFixed(4), "reduced nodes ms": place.toFixed(4) });
  });
  console.error(id, "trained", seconds.toFixed(0), "s, everything", ((performance.now() - clock) / 1000).toFixed(0), "s");
}
await takeTurn();
for (const measure of timings) measure();
const columns = Object.keys(Object.values(table)[0]);
console.table(Object.fromEntries(columns.map((c) => [c, Object.fromEntries(Object.entries(table).map(([k, line]) => [k, line[c]]))])));
