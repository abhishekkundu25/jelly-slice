// Usage: node bench/gpu.mjs <check|certify|holdout|speed|limits> [--json]
//   check    errors of a lone jelly against the frozen reference, in the scenes, with random starts and with kicks
//   certify  whether the choice of the contact points that are tested ever changes a bit
//   holdout  the same for the scenes that nobody may tune on
//   speed    throughput by number of jellies and by mould, and speed and error of one large batch
//   limits   what the GPU can do at best
// Builds dev/gpu.html to .builds/webgpu and drives it in a headless Chrome. Each part holds the lock below two minutes.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { takeTurn } from "./lock.ts";

const PORT = 5181;
const MOULDS = ["pudding", "cube", "ring", "heart", "star", "dome", "bear"];
const json = process.argv.includes("--json");
const part = process.argv[2];

const millions = (rate) => +(rate / 1e6).toFixed(1);
const tiny = (x) => x.toExponential(1);

function summary(mould, runs) {
  const worst = (key) => Math.max(...runs.map((run) => run[key]));
  return {
    mould, runs: runs.length, max: worst("max"), rms: Math.hypot(...runs.map((run) => run.rms)) / Math.sqrt(runs.length),
    nudged: worst("nudged"), above: runs.filter((run) => !(run.max < 0.004)).length,
    nudgedAbove: runs.filter((run) => !(run.nudged < 0.004)).length, asleep: runs.filter((run) => run.sleeps).length,
  };
}
const randomRow = (r) => ({ ...r, max: tiny(r.max), rms: tiny(r.rms), nudged: tiny(r.nudged) });

const PARTS = {
  async check(call) {
    const scenes = [];
    for (const name of ["land", "wobble", "rest"]) scenes.push(await call("scene", name));
    show("Lone jelly in the scenes, units", scenes.map((r) => ({ ...r, max: tiny(r.max), rms: tiny(r.rms) })));
    const random = [], kicked = [];
    for (const mould of MOULDS) {
      random.push(summary(mould, await call("random", mould, 16)));
      kicked.push(summary(mould, await call("random", mould, 16, { frames: 240, kicked: true })));
    }
    show("16 random starts of 180 frames each, units", random.map(randomRow));
    show("16 random starts of 240 frames each with a hard kick per second, units", kicked.map(randomRow));
    const settled = [];
    for (const mould of MOULDS) settled.push(await call("settle", mould));
    show("Top speed when sleep is off, units/s, and way made from 10 to 20 s", settled.map(({ mould, ...rest }) => ({
      mould, ...Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, tiny(value)])),
    })));
    return { scenes, random, kicked, settled };
  },

  async certify(call) {
    const moulds = [];
    for (const mould of MOULDS) moulds.push(await call("certify", mould, 256));
    show("Drops and hard kicks with the choice of stances against the same with all contact points", moulds);
    return { moulds };
  },

  async holdout(call) {
    const scenes = [];
    for (const name of ["soft ring", "firm bear"]) scenes.push(await call("scene", name));
    show("Lone jelly in the held-out scenes, units", scenes.map((r) => ({ ...r, max: tiny(r.max), rms: tiny(r.rms) })));
    return { scenes };
  },

  async speed(call) {
    const speedRow = (r) => ({
      mould: r.mould, jellies: r.count, substeps: r.substeps, "GPU ms": +r.gpuMs.toFixed(3), "wall ms": +r.wallMs.toFixed(3), "GPU M/s": millions(r.gpuRate), "wall M/s": millions(r.wallRate),
    });
    const counts = [];
    for (const count of [1, 2, 4, 12, 24, 48, 96, 192, 384, 768, 1536, 2200, 3072]) counts.push(await call("speed", "pudding", count, 1500));
    show("Awake puddings on the table", counts.map(speedRow));
    const long = await call("speed", "pudding", 1536, 8000);
    show("The same for eight seconds", [speedRow(long)]);
    const streamed = [];
    for (const substeps of [12, 6, 3, 1]) streamed.push(await call("speed", "pudding", 768, 1500, { substeps }));
    show("Substeps between two passes of the state through main memory", streamed.map(speedRow));
    const moulds = [], kicked = [];
    for (const mould of MOULDS) {
      moulds.push({ ...(await call("plan", mould)), ...(await call("speed", mould, 768, 1500)) });
      kicked.push(await call("speed", mould, 768, 1500, { kicked: true }));
    }
    show("All moulds with a hard kick per jelly and second", kicked.map(speedRow));
    show("All moulds", moulds.map((r) => ({
      ...speedRow(r), cells: r.cells, stances: r.stances.length, periods: `${r.stances[0].period} to ${r.stances.at(-1).period}`, "KB each": +(r.memory.each / 1024).toFixed(1), "prepare ms": Math.round(r.prepareMs),
    })));
    const batches = [];
    for (const mould of ["pudding", "star", "bear"]) batches.push(await call("batch", mould, 1024));
    show("Speed and error of the same run", batches.map((r) => ({
      mould: r.mould, jellies: r.count, frames: r.frames, awake: +r.awakeShare.toFixed(3), "GPU M/s": millions(r.gpuRate), "wall M/s": millions(r.wallRate),
      checked: r.checks.length, max: tiny(Math.max(...r.checks.map((c) => c.max))),
    })));
    const trips = [await call("roundTrip", "pudding", 1), await call("roundTrip", "pudding", 12)];
    show("From handing in a frame to reading its result", trips);
    return { counts, long, streamed, moulds, kicked, batches, trips };
  },

  async limits(call) {
    const limits = await call("limits");
    if (!json) console.log(limits);
    return limits;
  },
};

function show(title, rows) {
  if (json) return;
  console.log(`\n${title}`);
  console.table(rows);
}

if (!(part in PARTS)) {
  console.error(`Usage: node bench/gpu.mjs <${Object.keys(PARTS).join("|")}> [--json]`);
  process.exit(1);
}
const configFile = fileURLToPath(new URL("../dev/gpu.vite.ts", import.meta.url));
await build({ configFile, logLevel: "error" });
await takeTurn();
const server = await preview({ configFile, logLevel: "error", preview: { port: PORT, strictPort: true } });
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"] });
try {
  const page = await browser.newPage();
  const failed = new Promise((_, reject) => page.on("pageerror", reject));
  await page.goto(`http://localhost:${PORT}/dev/gpu.html`);
  await Promise.race([page.waitForFunction(() => window.gpu), failed]);
  const call = (name, ...args) => Promise.race([page.evaluate(([name, args]) => window.gpu[name](...args), [name, args]), failed]);
  const adapter = await call("info");
  if (adapter.isFallbackAdapter) throw new Error("Software adapter");
  if (!json) console.log(`Chrome ${browser.version()}, ${adapter.vendor} ${adapter.architecture}`);
  const result = await PARTS[part](call);
  if (json) console.log(JSON.stringify({ chrome: browser.version(), adapter, ...result }));
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
