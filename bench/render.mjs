// Usage: node bench/render.mjs <shots|motion|time|passes|change|reuse> [scene ...] [--quality high,medium,low] [--at <revision>] [--from <folder>] [--rounds 3] [--frames 40,52] [--small] [--save] [--refresh] [--out folder]
// shots   compares pictures with those of the reference, and writes the pictures and the differences to .shots/render.
//         --small compares with the smaller pictures in bench/render/reference, and --save replaces those.
//         Pictures of the reference are kept in .builds. --refresh makes them again, after a change of the scenes.
// motion  the same for 30 frames in a row, with pictures of the worst frame only. "Other change" is the share of pixels that change by over
//         2/255 more or less than in the reference from one frame to the next, which is how flicker would show.
//         "Densest spot" is the largest share of differing pixels in a square of 72x72.
// time    milliseconds per frame, on the GPU and on the CPU, of the working tree and of the reference in turn.
// passes  GPU time of every pass.
// change  milliseconds per frame of a page that runs by itself while the quality goes from high to medium to low
//         and back, and then a spatula appears and goes.
//         --load 4 draws every frame four times, like a slower GPU.
// reuse   how much of the jelly could show what it showed in the last frame, or what its neighbours show.
// --tweak depth+clear,depth  times the working tree plain and with each set of ideas in bench/render/tweak.ts instead.
// --against folder,folder  times the renderers in those folders (like .../name/src) next to the one in src, or compares pictures with the
//         first of them, instead of the reference.
// --phone draws on the screen of a phone. Its pictures are not kept, so compare them with --against.
// --at    draws with the renderer of that revision instead of the one in src. --from takes it from another folder.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { basename, dirname, extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { takeTurn } from "./lock.ts";
import { compare, compareMoving, difference } from "./render/compare.mjs";
import { decode, encode } from "./render/png.mjs";

/** The last commit before anybody worked on the renderer. */
const REFERENCE = "5bd2da3";
/** `full` is a large laptop screen. The committed pictures are small, because history keeps them for good. */
const SCREENS = {
  full: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  small: { viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 },
};
const ALL = ["pudding", "still", "orbit", "wobble", "halt", "pieces", "hole", "grinder", "spatula", "flavours", "edge"];
const PORT = 20000 + (process.pid % 20000);
/** Frames before the picture is taken, enough for the light, the film on the table and the focus to follow the jelly. */
const SHOT_AT = 33;

const root = resolve(import.meta.dirname, "..");
const [mode, ...rest] = process.argv.slice(2);
const option = (name, fallback) => {
  const at = rest.indexOf(`--${name}`);
  return at < 0 ? fallback : rest.splice(at, 2)[1];
};
const has = (name) => {
  const at = rest.indexOf(`--${name}`);
  if (at >= 0) rest.splice(at, 1);
  return at >= 0;
};
const qualities = option("quality", "high").split(",");
const revision = option("at", null);
const draft = option("from", null);
const tweaks = option("tweak", null)?.split("+") ?? null;
const rivals = option("against", null)?.split(",") ?? null;
const load = +option("load", 1);
/** The frames that `motion` compares, one after the other. */
const frames = option("frames", null)?.split(",").map(Number) ?? Array.from({ length: 30 }, (_, i) => SHOT_AT + i);
const rounds = +option("rounds", 3);
const out = resolve(option("out", join(root, ".shots/render")));
const save = has("save");
const refresh = has("refresh");
const small = has("small") || save;
const phone = has("phone");
const folder = join(root, ".builds/rendering");
const images = small ? join(root, "bench/render/reference") : join(folder, `pictures-${REFERENCE}`);
const known = (scene) => save || !small || existsSync(join(images, `${scene}-high.png`));
const scenes = rest.length ? rest : ALL.filter(known);

/** Builds the bench page with the renderer of a revision, or with the one in src. Returns the folder. */
async function bundle(at, from = draft ?? join(root, "src"), name = at ?? `work-${process.pid}`) {
  const outDir = join(folder, name);
  let src = at ? null : resolve(from);
  if (at) {
    const source = join(folder, `source-${at}`);
    mkdirSync(source, { recursive: true });
    execFileSync("tar", ["-x", "-C", source], { input: execFileSync("git", ["-C", root, "archive", at, "src"], { maxBuffer: 1e9 }) });
    src = join(source, "src");
  }
  await build({
    configFile: false, root, base: "./", logLevel: "warn",
    plugins: [{
      name: "renderer-of-a-revision",
      enforce: "pre",
      resolveId: (id, importer) => (id === "../../src/render" && importer?.endsWith("bench/render/page.ts") ? join(src, "render/index.ts") : null),
    }],
    build: { target: "es2023", outDir, emptyOutDir: true, chunkSizeWarningLimit: 5000, rolldownOptions: { input: join(root, "bench/render/page.html") } },
  });
  return outDir;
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

let browser;
async function open(name, scene, quality, tweak = null) {
  const page = await browser.newPage(SCREENS[small ? "small" : phone ? "phone" : "full"]);
  page.on("console", (m) => m.type() === "error" && console.log(`${scene}: ${m.text()}`));
  page.on("pageerror", (e) => console.log(`${scene}: ${e.stack}`));
  await page.goto(`http://localhost:${PORT}/${name}/bench/render/page.html?scene=${scene}&quality=${quality}${tweak ? `&tweak=${tweak}` : ""}`);
  await page.waitForFunction(() => window.api, null, { timeout: 60000 });
  return page;
}

async function shoot(name, scene, quality) {
  const page = await open(name, scene, quality);
  const picture = await shootFrame(page, SHOT_AT);
  await page.close();
  return picture;
}

async function shootFrame(page, at) {
  const [width, height] = await page.evaluate(() => window.api.size);
  const bytes = Buffer.from(await page.evaluate((count) => window.api.shoot(count), at), "base64");
  const data = new Uint8Array(3 * width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = 4 * ((height - 1 - y) * width + x);
      data.set(bytes.subarray(from, from + 3), 3 * (y * width + x));
    }
  return { width, height, data };
}

const short = (v) => (typeof v !== "number" || Number.isInteger(v) ? v : +v.toPrecision(3));
const table = (rows) => console.table(Object.fromEntries(Object.entries(rows).map(([k, row]) => [k, Object.fromEntries(Object.entries(row).map(([c, v]) => [c, short(v)]))])));

const work = await bundle(revision);
const reference = ["passes", "change", "reuse"].includes(mode) || small || tweaks || rivals ? null : await bundle(REFERENCE);
const others = [];
for (const [i, from] of (rivals ?? []).entries()) others.push([basename(dirname(resolve(from))), await bundle(null, from, `rival-${process.pid}-${i}`)]);
const nameOf = (path) => path.slice(folder.length + 1);
await new Promise((done) => server.listen(PORT, done));
if (mode !== "shots" && mode !== "motion" && mode !== "reuse") await takeTurn();
browser = await chromium.launch({
  channel: "chrome", headless: true,
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", ...(mode === "change" ? [] : ["--disable-gpu-vsync", "--disable-frame-rate-limit"])],
});

const rows = {};
if (mode === "motion") {
  const other = rivals ? others[0][1] : reference;
  for (const quality of qualities)
    for (const scene of scenes) {
      const pages = [await open(nameOf(other), scene, quality), await open(nameOf(work), scene, quality)];
      const found = [];
      let last = null, worstPair = null;
      for (const frame of frames) {
        const [a, b] = await Promise.all(pages.map((page) => shootFrame(page, frame)));
        found.push(compareMoving(a, b, last));
        last = [a, b];
        if (found.every(({ over }) => over <= found.at(-1).over)) worstPair = last;
      }
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, `${scene}-${quality}-moving.png`), encode(worstPair[1]));
      writeFileSync(join(out, `${scene}-${quality}-moving-difference.png`), encode(difference(...worstPair)));
      for (const page of pages) await page.close();
      const over = found.map((f) => f.over);
      const worst = over.indexOf(Math.max(...over));
      rows[`${scene} ${quality}`] = {
        "over 2, worst frame": over[worst], "frame": frames[worst], "over 2, mean": over.reduce((s, v) => s + v, 0) / frames.length,
        "largest": Math.max(...found.map((f) => f.largest)), "densest spot": Math.max(...found.map((f) => f.dense)),
        "other change over 2": Math.max(0, ...found.slice(1).map((f) => f.flicker)),
      };
    }
} else if (mode === "shots") {
  mkdirSync(out, { recursive: true });
  mkdirSync(images, { recursive: true });
  for (const quality of qualities)
    for (const scene of scenes) {
      const file = `${scene}-${quality}.png`;
      if (!small && !rivals && (refresh || !existsSync(join(images, file)))) writeFileSync(join(images, file), encode(await shoot(nameOf(reference), scene, quality)));
      const picture = await shoot(nameOf(work), scene, quality);
      writeFileSync(join(save ? images : out, file), encode(picture));
      if (save) continue;
      const before = rivals ? await shoot(nameOf(others[0][1]), scene, quality) : decode(readFileSync(join(images, file)));
      rows[`${scene} ${quality}`] = compare(before, picture);
      writeFileSync(join(out, `${scene}-${quality}-difference.png`), encode(difference(before, picture)));
    }
} else if (mode === "time") {
  const variants = rivals ? [["now", nameOf(work)], ...others.map(([label, path]) => [label, nameOf(path)])] : tweaks ? ["", ...tweaks].map((tweak) => [tweak || "plain", nameOf(work), tweak]) : [["before", nameOf(reference)], ["now", nameOf(work)]];
  const found = {};
  for (let round = 0; round < rounds; round++)
    for (const quality of qualities)
      for (const scene of scenes)
        for (const [label, name, tweak] of variants) {
          const page = await open(name, scene, quality, tweak);
          const result = await page.evaluate(() => window.api.time(40));
          await page.close();
          ((found[`${scene} ${quality}`] ??= {})[label] ??= []).push(result);
        }
  for (const [key, runs] of Object.entries(found)) {
    rows[key] = {};
    for (const [label, list] of Object.entries(runs)) {
      const best = (pick) => Math.min(...list.map(pick));
      Object.assign(rows[key], { [`gpu ${label}`]: best((r) => r.gpu.median), [`flow ${label}`]: best((r) => r.flow), [`cpu ${label}`]: best((r) => r.cpu.median) });
    }
  }
} else if (mode === "reuse") {
  for (const scene of scenes) {
    const page = await open(nameOf(work), scene, "high", "terms");
    const found = await page.evaluate(() => window.api.reuse(3));
    await page.close();
    for (const kind of ["time", "space"]) table(Object.fromEntries(found.map((row, i) => [`${scene} ${10 * (i + 1)}, ${kind}`, row[kind]])));
  }
} else if (mode === "change") {
  for (const scene of scenes)
    for (let round = 0; round < rounds; round++) {
      const page = await open(nameOf(work), scene, "high");
      const frames = await page.evaluate((load) => window.api.change(["medium", "low", "medium", "high", "spatula", "hand"], load, 60), load);
      await page.close();
      const usual = frames.map((f) => f.gap).toSorted((a, b) => a - b)[frames.length >> 1];
      console.log(`${scene}, drawn ${load} times, usual frame ${usual.toFixed(1)} ms`);
      frames.forEach(({ step }, i) => {
        if (step) console.log(`  to ${step}: ${frames.slice(i, i + 5).map((f) => `${f.gap.toFixed(0)} (script ${f.script.toFixed(1)}${f.calls.length ? `: ${f.calls.join(", ")}` : ""})`).join(" | ")}`);
      });
      console.log(`  others over 25 ms: ${frames.filter((f, i) => i > 5 && f.gap > 25 && i % 60 > 4).map((f) => f.gap.toFixed(0)).join(" ") || "none"}`);
    }
} else {
  for (const quality of qualities)
    for (const scene of scenes) {
      const page = await open(nameOf(work), scene, quality);
      const list = await page.evaluate(() => window.api.passes(25));
      const whole = await page.evaluate(() => window.api.time(25));
      await page.close();
      console.log(`${scene} ${quality}: whole frame ${whole.gpu.median.toFixed(2)} ms, in a row ${whole.flow.toFixed(2)} ms, sum of passes ${list.reduce((s, p) => s + p.time, 0).toFixed(2)} ms`);
      table(Object.fromEntries(list.map((p, i) => [`${i} ${p.name}`, { ms: p.time, draws: p.draws, size: `${p.width}x${p.height}` }])));
    }
}
if (Object.keys(rows).length) table(rows);
await browser.close();
server.close();
if (!revision) rmSync(work, { recursive: true });
for (const [, path] of others) rmSync(path, { recursive: true });
process.exit(0);
