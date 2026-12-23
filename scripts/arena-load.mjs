// Usage: node scripts/arena-load.mjs [--whole 6] [--pieces 20] [--cuts 8] [--seconds 10] [--slow 1] [--size 1440x900] [--ratio 2]
//        [--solid] [--later] [--profile [--under function] [--heavy 6]] [--shot file.png] [--no-build] [--port 5301]
// Keeps so many jellies in the air and cuts so often in a second, in the built page, paced by the screen, and tells what a
// frame costs. --later throws what comes later in the game. --slow 4 slows the page and its workers four times. All times are milliseconds.
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "./silent.mjs";
import { build } from "vite";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const flag = (name) => args.includes(name);
const load = { whole: +option("--whole", 6), pieces: +option("--pieces", 20), cuts: +option("--cuts", 8), seconds: +option("--seconds", 10), solid: flag("--solid"), later: flag("--later") };
const slow = +option("--slow", 1), port = +option("--port", 5301), ratio = +option("--ratio", 2), shot = option("--shot", null), under = option("--under", null), heavy = +option("--heavy", 0);
const [width, height] = option("--size", "1440x900").split("x").map(Number);
const root = resolve(import.meta.dirname, ".."), folder = join(root, ".arena/build");

if (!flag("--no-build")) await build({ root, configFile: false, base: "./", worker: { format: "es" }, logLevel: "error", build: { target: "es2023", outDir: folder, emptyOutDir: true, minify: false, rolldownOptions: { input: join(root, "arena.html") } } });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
// With these two headers the clock is exact.
const headers = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, "http://localhost"), path = join(folder, pathname === "/" ? "index.html" : pathname);
  if (!path.startsWith(folder) || !existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { ...headers, "Content-Type": types[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(response);
});
await new Promise((done) => server.listen(port, done));

/** Chrome slows only the page. So each worker waits after a piece of work for as long as a slower one would have needed. */
function slowWorkers(times) {
  const { Worker } = window;
  window.Worker = class extends Worker {
    constructor(url, options) {
      const code = `const early = []; let mine = null;
        const wait = (event) => { const start = performance.now(); mine(event); const end = performance.now() + ${times - 1} * (performance.now() - start); while (performance.now() < end); };
        self.addEventListener("message", (event) => (mine ? wait(event) : early.push(event)));
        Object.defineProperty(self, "onmessage", { set(to) { mine = to; for (const event of early.splice(0)) wait(event); }, get: () => mine });
        await import(${JSON.stringify(new URL(url, location.href).href)});`;
      super(URL.createObjectURL(new Blob([code], { type: "text/javascript" })), options);
    }
  };
}

/** Runs in the page. */
function play({ whole, pieces, cuts, seconds, solid, later }) {
  const { arena, page } = window, { half } = arena, moulds = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel"];
  /** What comes later in the game, in its own colours. */
  const guests = [["roll", "roulade"], ["cat", "ginger"], ["planet", "saturn"], ["avocado", "avocado"], ["egg", "lychee"], ["medusa", "medusa"], ["cake", "gateau"], ...["candy", "mango", "peppermint", "floss", "truffle", "galaxy"].map((flavour) => [null, flavour])];
  let seed = 11, id = 1000, cutsMade = 0, tosses = 0, last = 0;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647, pick = (list) => list[Math.floor(random() * list.length)];
  const frames = [], early = [], WARM = 3;
  /** So that the profile can be laid over the clock of the page. */
  function markOfTheLoad() {
    const start = performance.now();
    while (performance.now() < start + 3);
    return start;
  }
  const mark = markOfTheLoad();
  return new Promise((done) => {
    let began = 0;
    const tick = (now) => {
      began ||= now;
      const time = (now - began) / 1000, all = [...arena.pieces.values()], wholes = all.filter(({ share }) => share === 1);
      const start = performance.now();
      if (wholes.length + arena.waiting.length < whole && time > tosses) {
        tosses = time + 0.12;
        const x = (random() - 0.5) * 1.5 * half.x;
        const [own, colour] = later ? pick(guests) : [null, null], isHollow = !solid && (!later || own === "egg" || colour === "floss" || colour === "galaxy");
        arena.do({ kind: "toss", toss: { id: id++, mould: own ?? pick(moulds), flavour: colour ?? pick(["strawberry", "lime", "orange", "blueberry", "rainbow"]), liquid: isHollow ? pick(["honey", "cherry", "raspberry"]) : null, size: 0.8 + 0.3 * random(), from: { x, y: -half.y - 1.4 }, peak: { x: x * 0.5, y: half.y * (0.2 + 0.6 * random()) }, spin: 0.2 + 0.4 * random(), hazard: false, delay: 0 } });
      }
      let made = 0;
      if (cutsMade < cuts * time) {
        // What is still whole only when there would be too few pieces.
        const inside = all.filter(({ share, state: { middle: [x, y], reach } }) => share > 0.06 && Math.abs(x) < half.x && Math.abs(y) + reach < half.y);
        const large = inside.filter(({ share }) => share < 1), one = pick(all.length - wholes.length < pieces && wholes.length >= whole - 1 ? inside.filter(({ share }) => share === 1) : large.length ? large : inside);
        if (one) {
          const [x, y, z] = one.state.middle, near = 18 / (18 - z), turn = 6.3 * random(), dx = 3 * Math.cos(turn), dy = 3 * Math.sin(turn);
          const at = (t) => ({ x: x * near + t * dx, y: y * near + t * dy });
          arena.stroke("start", at(-1));
          for (const t of [-0.5, 0, 0.5]) arena.stroke("move", at(t));
          arena.stroke("end", at(1));
        }
      }
      const events = page.frame(last ? Math.min(0.1, (now - last) / 1000) : 1 / 60);
      const script = performance.now() - start;
      made = events.filter(({ kind }) => kind === "cut").length;
      cutsMade = Math.max(cutsMade + made, cuts * (time - 0.5));
      (time > WARM ? frames : early).push({ start, script, gap: now - last, made, whole: wholes.length, pieces: all.length - wholes.length, late: 1000 * (arena.liquids.clock - arena.liquids.meshMoment.clock), drops: arena.liquids.latest?.report.count ?? 0, solving: (arena.liquids.latest?.report.solving ?? 0) + (arena.liquids.latest?.report.drawing ?? 0) });
      last = now;
      if (time > WARM + seconds) done([mark, frames, early]);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio });
page.on("pageerror", (error) => console.log("error:", error.stack));
page.on("console", (message) => message.type() === "error" && console.log(message.text().slice(0, 1000)));
if (slow > 1) await page.addInitScript(slowWorkers, slow);
await page.goto(`http://localhost:${port}/arena.html`);
await page.waitForFunction(() => window.page, null, { timeout: 60000 });
console.log(`the page took ${await page.evaluate(() => Math.round(performance.now()))} ms, and all was ready after ${await page.evaluate(async () => (await window.page.ready, Math.round(performance.now())))} ms`);
const session = await page.context().newCDPSession(page);
if (slow > 1) await session.send("Emulation.setCPUThrottlingRate", { rate: slow });
if (flag("--profile")) {
  await session.send("Profiler.enable");
  await session.send("Profiler.setSamplingInterval", { interval: 200 });
  await session.send("Profiler.start");
}
const [mark, frames, early] = await page.evaluate(play, load);
const profile = flag("--profile") ? (await session.send("Profiler.stop")).profile : null;
await session.send("HeapProfiler.enable");
await session.send("HeapProfiler.collectGarbage");
const { usedSize } = await session.send("Runtime.getHeapUsage");
console.log(`heap ${(usedSize / 1e6).toFixed(1)} MB after ${load.seconds} s`);
if (shot) await page.screenshot({ path: shot });
await browser.close();
server.close();

const quantile = (list, q) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(q * list.length))];
const mean = (list) => list.reduce((sum, a) => sum + a, 0) / Math.max(1, list.length), of = (name) => frames.map((frame) => frame[name]);
const row = (list) => ({ mean: +mean(list).toFixed(2), p95: +quantile(list, 0.95).toFixed(2), worst: +Math.max(...list).toFixed(2) });
const cutting = frames.filter(({ made }) => made > 0);
console.table({ "script, all frames": row(of("script")), "script, frames with a cut": row(cutting.map(({ script }) => script)), "from one start to the next": row(frames.slice(1).map(({ start }, i) => start - frames[i].start)), "liquid, on its thread": row(of("solving")), "liquid, older than the jelly": row(of("late")) });
console.log(`the first three seconds: worst scripts ${early.map(({ script }) => script).sort((a, b) => b - a).slice(0, 6).map((a) => a.toFixed(1)).join(" ")}`);
console.log(`slow ${slow}: ${mean(of("whole")).toFixed(1)} whole, ${mean(of("pieces")).toFixed(1)} pieces, ${(of("made").reduce((a, b) => a + b, 0) / load.seconds).toFixed(1)} cuts/s, ${mean(of("drops")).toFixed(0)} particles (most ${Math.max(...of("drops"))}), ${frames.length} frames, ${of("script").filter((script) => script > 16.7).length} with more script than fits, ${frames.filter(({ start }, i) => i > 0 && start - frames[i - 1].start > 25).length} that began 8 ms late or more`);
if (profile) {
  const { nodes, samples, timeDeltas } = profile, self = new Map(), total = new Map(), byId = new Map(nodes.map((node) => [node.id, node]));
  for (const node of nodes) for (const child of node.children ?? []) byId.get(child).parent = node;
  const isUnder = (node) => node && (node.callFrame.functionName === under || isUnder(node.parent));
  const times = [];
  timeDeltas.reduce((clock, delta) => (times.push(clock + delta), clock + delta), 0);
  const off = times[samples.findIndex((id) => byId.get(id).callFrame.functionName === "markOfTheLoad")] / 1000 - mark;
  const long = frames.filter(({ script }) => script > heavy);
  let f = 0;
  samples.forEach((id, i) => {
    const at = times[i] / 1000 - off;
    while (f < long.length && at > long[f].start + long[f].script) f++;
    if (heavy && (f === long.length || at < long[f].start)) return;
    if (under && !isUnder(byId.get(id))) return;
    const seen = new Set();
    for (let node = byId.get(id), first = true; node; node = node.parent, first = false) {
      const { functionName, lineNumber } = node.callFrame, name = `${functionName || "(anonymous)"}:${lineNumber + 1}`;
      if (first) self.set(name, (self.get(name) ?? 0) + timeDeltas[i]);
      if (!seen.has(name)) total.set(name, (total.get(name) ?? 0) + timeDeltas[i]);
      seen.add(name);
    }
  });
  const all = heavy ? long.length : under ? (load.seconds + 3) * load.cuts : (load.seconds + 3) * 60;
  for (const [title, map, count] of [["itself", self, 40], ["with what it calls", total, 60]]) {
    console.log(`ms per ${heavy ? "long frame" : under ? "cut" : "frame"}, ${title}`);
    console.log([...map].sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, t]) => `  ${(t / 1000 / all).toFixed(3)} ${name}`).join("\n"));
  }
}
process.exit(0);
