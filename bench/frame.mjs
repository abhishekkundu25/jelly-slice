// Usage: node bench/frame.mjs [scene ...] [--of now,before] [--rounds 3] [--mould Pudding] [--profile] [--raw] [--flat]
// Where the time of the main thread goes in the built app, for usual frames and for the longest ones. Every load of the
// page is a new browser. All times are milliseconds on the main thread, except "all threads", which is the processor time of
// the whole page process, workers and garbage collection included.
//   now         src as it is
//   <revision>  src of that commit, for example 0f2609c
//   <revision>+ src of that commit, with the folders that this track owns taken from now. Others change the renderer meanwhile.
// --quiet s  waits up to s seconds until other programs are still, because they raise the clock
// --busy n   runs n processes beside the page that do nothing but count, to see what the clock does
// --alone    takes the worker away, as in a browser that has none
// --profile  also samples the stack and lists the functions that hold the main thread longest
// Cycles take x: how much longer a fixed count of cycles takes right after a frame than in a loop without pauses.
// --flat     also plays the frames of a scene without pauses, which shows what the pauses cost (the processor lowers its clock)
import { execFileSync, spawn } from "node:child_process";
import { cpSync, createReadStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { drive } from "./frame/drive.mjs";
import { neighbours, untilQuiet } from "./frame/quiet.mjs";
import { takeTurn } from "./lock.ts";

const PORT = 5196;
const SCREEN = { width: 1440, height: 900 };
const root = resolve(import.meta.dirname, "..");
const folder = join(root, ".builds/offload");
const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const flag = (name) => args.includes(name) && args.splice(args.indexOf(name), 1).length > 0;
const variants = option("--of", "now").split(",");
const rounds = Number(option("--rounds", 3));
const mould = option("--mould", "Pudding");
const profile = flag("--profile"), raw = flag("--raw"), flat = flag("--flat");
const patience = Number(option("--quiet", 0)), counting = Number(option("--busy", 0));
const USUAL = ["idle", "moving", "stack", "pieces", "hand", "poke", "hammer", "spatula", "time", "float"];
const ACTIONS = ["slice", "tear", "smash", "drop", "mould", "hole", "grinder"];
const shot = flag("--shot"), alone = flag("--alone");
const scenes = args.length ? args : [...USUAL, ...ACTIONS];

const OWN = ["app/beat.ts", "app/float.ts", "app/gadget.ts", "app/grinder.ts", "app/hand.ts", "app/hole.ts", "app/lab.ts",
  "app/mallet.ts", "app/poke.ts", "app/spatula.ts", "app/stone.ts", "app/swipe.ts", "app/timeline.ts", "app/tool.ts", "main.ts", "physics", "geometry", "wasm", "worker", "audio"];

function sourceOf(variant) {
  if (variant === "now") return join(root, "src");
  const revision = variant.replace("+", "");
  const at = join(folder, `source-${variant}`);
  rmSync(at, { recursive: true, force: true });
  mkdirSync(at, { recursive: true });
  execFileSync("tar", ["-x", "-C", at], { input: execFileSync("git", ["-C", root, "archive", revision, "src", "index.html"], { maxBuffer: 1e9 }) });
  if (variant.endsWith("+")) for (const path of OWN) if (existsSync(join(root, "src", path))) cpSync(join(root, "src", path), join(at, "src", path), { recursive: true });
  return join(at, "src");
}

/** The app hands its parts over, so that the page can put a clock around each. */
async function bundle(variant) {
  const src = sourceOf(variant);
  const top = resolve(src, "..");
  await build({
    configFile: false, root: top, base: "./", logLevel: "warn",
    worker: { format: "es" },
    plugins: [{
      name: "hand-over-the-parts",
      transform(code, id) {
        if (!id.endsWith("/src/main.ts")) return;
        const at = code.indexOf("Object.assign(window, {");
        if (at < 0 || !code.includes("if (import.meta.env.DEV)")) throw new Error("main.ts has changed");
        return code.replace("if (import.meta.env.DEV)", "if (true)").replace("Object.assign(window, {", "Object.assign(window, { tools, ui, audio,");
      },
    }],
    build: { target: "es2023", minify: false, outDir: join(folder, variant), emptyOutDir: true, chunkSizeWarningLimit: 9000, rolldownOptions: { input: join(top, "index.html") } },
  });
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
/** The two headers give the page a clock of 5 microseconds instead of 100. --plain leaves them out, as GitHub Pages does. */
const HEADERS = flag("--plain") ? {} : { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };
const server = createServer((request, response) => {
  const path = join(folder, new URL(request.url, "http://localhost").pathname);
  if (!path.startsWith(folder) || !existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(response);
});

for (const variant of variants) await bundle(variant);
await new Promise((done) => server.listen(PORT, "127.0.0.1", done));
// The lock is not held while waiting.
if (patience) await untilQuiet(0.5, patience);
await takeTurn();

const counters = Array.from({ length: counting }, () => spawn("nice", ["-n", "10", process.execPath, "-e", "for (;;);"]));
process.on("exit", () => counters.forEach((child) => child.kill()));

let version = "";
async function play(variant, scene, turn) {
  const { cores } = neighbours();
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  version = browser.version();
  const page = await browser.newPage({ viewport: SCREEN, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => console.log(`${variant} ${scene}: ${e.stack}`));
  page.on("console", (m) => m.type() === "error" && console.log(`${variant} ${scene}: ${m.text()}`));
  if (alone) await page.addInitScript(() => delete window.Worker);
  await page.addInitScript(drive);
  await page.goto(`http://127.0.0.1:${PORT}/${variant}/index.html`);
  const session = await page.context().newCDPSession(page);
  await session.send("Performance.enable", { timeDomain: "threadTicks" });
  const metrics = async () => Object.fromEntries((await session.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]));
  await page.evaluate(([scene, mould]) => window.prepare(scene, mould), [scene, mould]);
  await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
  if (profile && turn === 0) {
    await session.send("Profiler.enable");
    await session.send("Profiler.setSamplingInterval", { interval: 100 });
    await session.send("Profiler.start");
  }
  const before = await metrics();
  await page.evaluate(() => window.go());
  await page.waitForFunction(() => window.finished, null, { timeout: 120000, polling: 100 });
  const after = await metrics();
  const found = profile && turn === 0 ? (await session.send("Profiler.stop")).profile : null;
  const [frames, markedAt, tally] = await page.evaluate(() => [window.frames_, window.markedAt, Object.entries(window.lab.partner?.tally ?? {}).map(([k, v]) => [k, v - window.tally[k]])]);
  const packed = flat ? await page.evaluate(() => window.flat()) : null;
  if (shot) await page.screenshot({ path: join(folder, `${variant}-${scene}.png`) });
  await browser.close();
  const per = (name) => (1000 * (after[name] - before[name])) / frames.length;
  return { markedAt, cores, frames, tally: tally.filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v}`).join(", "), packed, found, thread: per("TaskDuration"), all: per("ProcessTime"), style: per("RecalcStyleDuration") + per("LayoutDuration") };
}

const runs = {};
for (let turn = 0; turn < rounds; turn++) {
  for (const scene of scenes) {
    for (const variant of variants.map((_, i) => variants[(i + turn) % variants.length])) ((runs[scene] ??= {})[variant] ??= []).push(await play(variant, scene, turn));
  }
}
server.close();

const quantile = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];
const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
const ms = (x) => +x.toFixed(2);
const stagesOf = (frames) => {
  const names = [...new Set(frames.flatMap((f) => Object.keys(f.stages)))];
  return Object.fromEntries(names.map((name) => [name, mean(frames.map((f) => f.stages[name] ?? 0))]).sort((a, b) => b[1] - a[1]));
};
console.log(`${mould} in Chrome ${version}, ${SCREEN.width}x${SCREEN.height} at 2 pixels, quality High, ${rounds} fresh browsers each. Milliseconds.`);

const summary = {}, stages = {}, longest = {}, tallies = {};
for (const [scene, byVariant] of Object.entries(runs)) {
  for (const [variant, plays] of Object.entries(byVariant)) {
    const key = `${scene} ${variant}`;
    // Now and then the processor runs a whole browser at half its speed, so the run in the middle is shown.
    const middle = [...plays].sort((a, b) => mean(a.frames.map((f) => f.total)) - mean(b.frames.map((f) => f.total)))[plays.length >> 1];
    const totals = middle.frames.map((f) => f.total);
    const worst = plays.map((p) => p.frames.reduce((a, b) => (b.total > a.total ? b : a)));
    const inside = stagesOf(middle.frames);
    summary[key] = {
      mean: ms(mean(totals)), median: ms(quantile(totals, 0.5)), "p95": ms(quantile(totals, 0.95)),
      "longest, each run": worst.map((f) => f.total.toFixed(1)).join(" "), "over 8": plays.map((p) => p.frames.filter((f) => f.total > 8).length).join(" "),
      "whole thread": ms(middle.thread), "all threads": ms(middle.all), "style": ms(middle.style),
      unexplained: ms(inside.rest ?? 0),
      ...(middle.packed && { "without pauses": ms(mean(middle.packed)) }),
      "cycles take x": ms(mean(middle.frames.map((f) => f.slow))), "at full clock": ms(mean(middle.frames.map((f) => f.total / f.slow))),
      "others, cores": plays.map((p) => p.cores.toFixed(1)).join(" "),
      lag: ms(mean(middle.frames.map((f) => f.lag))),
    };
    tallies[key] = plays.map((p) => p.tally).join(" | ");
    stages[key] = Object.fromEntries(Object.entries(inside).filter(([, v]) => v >= 0.005).map(([k, v]) => [k, ms(v)]));
    const typical = [...worst].sort((a, b) => a.total - b.total)[worst.length >> 1];
    longest[key] = { label: typical.label, total: ms(typical.total), ...Object.fromEntries(Object.entries(typical.stages).sort((a, b) => b[1] - a[1]).filter(([, v]) => v > 0.2).map(([k, v]) => [k, ms(v)])) };
    if (raw) for (const f of middle.frames.filter((f) => f.total > 6)) console.log(key, f.label, ms(f.total), JSON.stringify(Object.fromEntries(Object.entries(f.stages).filter(([, v]) => v > 0.2).map(([k, v]) => [k, ms(v)]))));
    const { found } = plays[0];
    if (found) {
      const { frames, markedAt } = plays[0];
      console.log(`${key}: ms per frame in each function\n${hottest(found, markedAt, frames, 30)}`);
      const heavy = frames.filter((f) => f.total > 6);
      if (heavy.length > 0) console.log(`${key}: ms per frame in each function in the ${heavy.length} frames over 6 ms\n${hottest(found, markedAt, heavy, 45)}`);
      const long = frames.reduce((a, b) => (b.total > a.total ? b : a));
      console.log(`${key}: ms in each function in the longest frame, ${ms(long.total)} ms, ${long.label}\n${hottest(found, markedAt, [long], 20)}`);
    }
  }
}
console.table(summary);
console.log("Mean per frame, each stage without the stages inside it. `rest` is what no clock covers.");
for (const [key, row] of Object.entries(stages)) console.log(`  ${key.padEnd(20)} ${Object.entries(row).map(([k, v]) => `${k} ${v}`).join(", ")}`);
console.log("What came from the worker, each run.");
for (const [key, row] of Object.entries(tallies)) if (row.replaceAll(" | ", "")) console.log(`  ${key.padEnd(20)} ${row}`);
console.log("The longest frame.");
for (const [key, row] of Object.entries(longest)) console.log(`  ${key.padEnd(20)} ${Object.entries(row).map(([k, v]) => `${k} ${v}`).join(", ")}`);
process.exit(0);

/** Functions with the callers that stand between them and the app's parts, by the time spent in them during these frames. */
function hottest({ nodes, samples, timeDeltas, startTime }, markedAt, frames, most) {
  const time = new Map(), byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) for (const child of node.children ?? []) byId.get(child).parent = node;
  const name = ({ callFrame: { functionName, lineNumber } }) => `${functionName || "(anonymous)"}:${lineNumber + 1}`;
  const times = [];
  let clock = startTime;
  for (const delta of timeDeltas) times.push((clock += delta) / 1000);
  const offset = markedAt - times[samples.findIndex((id) => byId.get(id).callFrame.functionName === "markOfTheBench")];
  let f = 0;
  const sorted = [...frames].sort((a, b) => a.start - b.start);
  samples.forEach((id, i) => {
    const at = times[i] + offset;
    while (f < sorted.length && at > sorted[f].start + sorted[f].total) f++;
    if (f === sorted.length || at < sorted[f].start) return;
    const chain = [];
    for (let node = byId.get(id); node && chain.length < 4; node = node.parent) if (!/book|enter|leave/.test(node.callFrame.functionName) && !(node.callFrame.functionName === "" && node.callFrame.lineNumber < 45)) chain.push(name(node));
    const key = chain.join(" < ");
    time.set(key, (time.get(key) ?? 0) + (timeDeltas[i + 1] ?? 0) / 1000);
  });
  return [...time].sort((a, b) => b[1] - a[1]).slice(0, most).map(([name, t]) => `  ${(t / frames.length).toFixed(3)} ${name}`).join("\n");
}
