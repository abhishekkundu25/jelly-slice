// Usage: node native/tools/cores.ts
// Throughput of independent worlds, one per worker thread: the most that more cores can give. Every world plays a
// wobbling pudding that is kicked again before it can fall asleep.
import { cpus } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { createPhysics as createReference } from "../../bench/reference/physics/index.ts";
import { FRAME, mould } from "../../bench/scenarios.ts";
import { createPhysics } from "../../src/physics/index.ts";

const SUBSTEPS = 12;
const SECONDS = 3;

if (isMainThread) {
  const { takeTurn } = await import("../../bench/lock.ts");
  await takeTurn();
  const cells = mould("pudding").lattice.fill.length;
  const rows: Record<string, Record<string, string | number>> = {};
  const single: Record<string, number> = {};
  for (const engine of ["reference", "now"]) {
    for (const count of [1, 2, 3, 4, 6, 8, 12].filter((n) => n <= cpus().length)) {
      const go = new Int32Array(new SharedArrayBuffer(8));
      const workers = Array.from({ length: count }, () => new Worker(new URL(import.meta.url), { workerData: { engine, go } }));
      const next = () => Promise.all(workers.map((w) => new Promise<number>((done) => w.once("message", done))));
      await next();
      const results = next();
      Atomics.store(go, 0, 1);
      Atomics.notify(go, 0);
      const rates = await results;
      await Promise.all(workers.map((w) => w.terminate()));
      const rate = (rates.reduce((a, b) => a + b, 0) * cells * SUBSTEPS) / 1e6;
      single[engine] ??= rate;
      rows[`${engine}, ${count}`] = {
        "M cell-substeps/s": +rate.toFixed(1), "x one core": +(rate / single[engine]).toFixed(2),
        "x reference on one core": +(rate / single.reference).toFixed(2),
      };
    }
  }
  console.table(rows);
} else {
  const { engine, go } = workerData as { engine: string; go: Int32Array };
  const physics = (engine === "now" ? createPhysics : createReference)();
  physics.addBody(mould("pudding"), [0, 0.02, 0]);
  let frame = 0;
  const play = () => {
    if (frame++ % 60 === 30) physics.impulse([0, 1.4, 0], 1.6, [9, 0, 3]);
    physics.step(FRAME);
  };
  for (let i = 0; i < 400; i++) play();
  parentPort!.postMessage(0);
  Atomics.wait(go, 0, 0);
  const start = performance.now();
  let count = 0;
  for (; performance.now() - start < 1000 * SECONDS; count++) play();
  parentPort!.postMessage((1000 * count) / (performance.now() - start));
}
