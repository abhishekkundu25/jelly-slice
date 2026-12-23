// Usage: node bench/cut-app.mjs [--rounds 5] [--mould Pudding] [--only now]
// Plays the finished app in Chrome: swipes slice a fresh jelly four times, then a mallet smashes a new one. Every load
// of the page is a new process, so the first slice is as slow as it is for a visitor. Times the work of the main thread
// per frame, in the same app with three versions of the code that cuts:
// before  the frozen geometry and physics of bench/reference-geometry
// now     src as it is
// spread  the same, and the mallet spends 1 ms on cuts instead of 3
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { takeTurn } from "./lock.ts";

const PORT = 5197;
const SCREEN = { width: 1440, height: 900 };
const root = resolve(import.meta.dirname, "..");
const folder = join(root, ".builds/cutting");
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const rounds = Number(option("--rounds", 5));
const mould = option("--mould", "Pudding");
const only = option("--only", null);
const variants = only ? only.split(",") : ["before", "now", "spread"];

/** Times what the app asks of geometry and physics. */
const CLOCK = `
const times = (globalThis.stageTimes ??= { cuts: 0, cut: 0, split: 0, step: 0, deform: 0, seams: 0 });
export const clock = (name, run) => (...args) => {
  const start = performance.now();
  try { return run(...args); } finally { times[name] += performance.now() - start; }
};
export { times };`;
const GEOMETRY = (from) => `
import { clock, times } from "virtual:clock";
import * as all from ${JSON.stringify(from)};
export const createMould = all.createMould, createNugget = all.createNugget;
export const deformSurface = clock("deform", all.deformSurface);
const cut = clock("cut", all.cutBody);
export const cutBody = (...args) => { const out = cut(...args); if (out) times.cuts++; return out; };`;
const PHYSICS = (from) => `
import { clock } from "virtual:clock";
import * as all from ${JSON.stringify(from)};
export const createPhysics = () => {
  const physics = all.createPhysics();
  physics.splitBody = clock("split", physics.splitBody.bind(physics));
  physics.step = clock("step", physics.step.bind(physics));
  return physics;
};`;

const SEAMS = (from) => `
import { clock } from "virtual:clock";
import * as all from ${JSON.stringify(from)};
export class Seams {
  constructor() {
    const seams = new all.Seams();
    for (const name of ["add", "remove", "update"]) this[name] = clock("seams", seams[name].bind(seams));
  }
}`;

async function bundle(variant) {
  const from = variant === "before" ? join(root, "bench/reference-geometry") : join(root, "src");
  await build({
    configFile: false, root, base: "./", logLevel: "warn",
    plugins: [{
      name: "geometry-and-physics-with-a-clock",
      enforce: "pre",
      resolveId(id, importer) {
        if (id === "virtual:clock") return "\0clock";
        if (importer?.includes("/src/app/") && (id === "../geometry" || id === "../physics")) return `\0timed${id.slice(2)}`;
        if (importer?.endsWith("/src/render/stage.ts") && id === "../geometry/seams") return "\0timed/seams";
      },
      transform(code, id) {
        if (variant !== "spread") return;
        const edits = {
          "/src/app/mallet.ts": ["const CUT_BUDGET = 3;", "const CUT_BUDGET = 1;"],
        };
        const edit = Object.entries(edits).find(([file]) => id.endsWith(file))?.[1];
        if (!edit) return;
        if (!code.includes(edit[0])) throw new Error(`${id} has changed`);
        return code.replace(...edit);
      },
      load(id) {
        if (id === "\0clock") return CLOCK;
        if (id === "\0timed/geometry") return GEOMETRY(join(from, "geometry/index.ts"));
        if (id === "\0timed/seams") return SEAMS(join(root, variant === "before" ? "bench/reference-geometry/seams.ts" : "src/geometry/seams.ts"));
        if (id === "\0timed/physics") return PHYSICS(join(from, "physics/index.ts"));
      },
    }],
    build: { target: "es2023", outDir: join(folder, variant), emptyOutDir: true, chunkSizeWarningLimit: 5000, rolldownOptions: { input: join(root, "index.html") } },
  });
}

/** Runs in the page before the app. Calls the script of the play before each frame and times the frame of the app. */
function drive() {
  let state = 4711;
  Math.random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  Element.prototype.setPointerCapture = () => {};
  const frames = (window.frames_ = []);
  const queue = (window.queue = []);
  const request = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (run) => request((now) => {
    queue.shift()?.();
    const before = { ...globalThis.stageTimes };
    const start = performance.now();
    run(now);
    const frame = { total: performance.now() - start, label: window.label, now };
    for (const key in before) frame[key] = globalThis.stageTimes[key] - before[key];
    frames.push(frame);
  });
  const wait = (count) => { for (let i = 0; i < count; i++) queue.push(() => {}); };
  const pointer = (type, x, y) => document.querySelector("#scene").dispatchEvent(
    new PointerEvent(type, { pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y, bubbles: true }));
  const swipe = (label, [x0, y0], [x1, y1], count) => {
    queue.push(() => { window.label = label; pointer("pointermove", x0, y0); pointer("pointerdown", x0, y0); });
    for (let i = 1; i <= count; i++) queue.push(() => pointer("pointermove", x0 + ((x1 - x0) * i) / count, y0 + ((y1 - y0) * i) / count));
    queue.push(() => pointer("pointerup", x1, y1));
    wait(45);
  };
  const choose = (name) => queue.push(() => document.querySelector(`[aria-label="${name}"]`).click());
  const X = innerWidth / 2, Y = innerHeight / 2;
  window.play = (mould) => {
    choose(mould);
    wait(100);
    choose("Slice");
    wait(5);
    swipe("slice 1", [X + 10, Y - 190], [X - 5, Y + 260], 24);
    swipe("slice 2", [X - 260, Y + 20], [X + 260, Y + 30], 24);
    swipe("slice 3", [X - 90, Y - 190], [X - 100, Y + 260], 24);
    swipe("slice 4", [X + 110, Y - 190], [X + 100, Y + 260], 24);
    choose(mould);
    choose("Smash");
    wait(100);
    queue.push(() => { window.label = "smash"; pointer("pointermove", X, Y); pointer("pointerdown", X, Y); });
    queue.push(() => pointer("pointerup", X, Y));
    wait(90);
    queue.push(() => (window.finished = true));
  };
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
/** The two headers give the page a clock of 5 microseconds instead of 100. */
const HEADERS = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };
const server = createServer((request, response) => {
  const path = join(folder, new URL(request.url, "http://localhost").pathname);
  if (!path.startsWith(folder) || !existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(response);
});

for (const variant of variants) await bundle(variant);
await new Promise((done) => server.listen(PORT, "127.0.0.1", done));
await takeTurn();
const runs = Object.fromEntries(variants.map((variant) => [variant, []]));
let version = "";
for (let round = 0; round < rounds; round++) {
  for (const variant of variants.map((_, i) => variants[(i + round) % variants.length])) {
    const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
    version = browser.version();
    const page = await browser.newPage({ viewport: SCREEN, deviceScaleFactor: 2 });
    page.on("pageerror", (e) => console.log(`${variant}: ${e.stack}`));
    await page.addInitScript(drive);
    await page.goto(`http://127.0.0.1:${PORT}/${variant}/index.html`);
    await page.evaluate((name) => window.play(name), mould);
    await page.waitForFunction(() => window.finished, null, { timeout: 120000, polling: 250 });
    if (args.includes("--shot") && round === 0) await page.screenshot({ path: join(folder, `${variant}.png`) });
    runs[variant].push(await page.evaluate(() => window.frames_));
    await browser.close();
    if (args.includes("--raw")) console.log(JSON.stringify(runs[variant].at(-1).filter((f) => f.total > 6 || f.cuts)));
  }
}
server.close();

const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const KEYS = ["cut", "split", "step", "deform", "seams"];
const sum = (frames, key) => frames.reduce((s, frame) => s + frame[key], 0);
const ms = (x) => +x.toFixed(1);
const rows = {};
for (const label of ["slice 1", "slice 2", "slice 3", "slice 4", "smash"]) {
  for (const variant of variants) {
    const plays = runs[variant].map((all) => {
      const frames = all.filter((frame) => frame.label === label);
      const longest = frames.filter((f) => f.cuts > 0).reduce((a, b) => (b.total > a.total ? b : a), { total: 0, cuts: 0 });
      return { frames, longest };
    }).filter(({ longest }) => longest.cuts > 0).sort((a, b) => a.longest.total - b.longest.total);
    // Now and then the processor runs a whole browser at half its speed, so the run at the lower quartile is shown.
    const play = plays[plays.length >> 2];
    if (!play) continue;
    const { frames, longest } = play;
    rows[`${label} ${variant}`] = {
      cuts: sum(frames, "cuts"), "cuts in it": longest.cuts,
      ...Object.fromEntries(KEYS.map((key) => [key, ms(longest[key])])),
      rest: ms(longest.total - KEYS.reduce((s, key) => s + longest[key], 0)),
      longest: ms(longest.total),
      "over 8 ms": frames.filter((f) => f.total > 8).length,
      "usual frame": ms(median(frames.map((f) => f.total))),
    };
  }
}
console.log(`${mould} in Chrome ${version}, ${SCREEN.width}x${SCREEN.height} at 2 pixels. Lower quartile of ${rounds} fresh browsers, milliseconds on the main thread in the longest frame with a cut.`);
console.table(rows);
process.exit(0);
