// Usage: node bench/cut-engines.mjs
// Plays the scenes of bench/cut-scenes.ts in the engine of Safari and in Firefox with a new profile, with src and with
// the frozen copy. Checks that both make the same pieces to the last bit there too, and times them. Engines round some
// functions of Math in their own way.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { takeTurn } from "./lock.ts";

const root = resolve(import.meta.dirname, "..");
const JSC = "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc";
const FIREFOX = "/Applications/Firefox.app/Contents/MacOS/firefox";
const ENTRY = `
import { differences } from "/bench/cut-same.ts";
import { Bench, MOULDS, SCENES, STAGES } from "/bench/cut-scenes.ts";
import * as oldGeometry from "/bench/reference-geometry/geometry/index.ts";
import { createPhysics as createOldPhysics } from "/bench/reference-geometry/physics/index.ts";
import { Seams as OldSeams } from "/bench/reference-geometry/seams.ts";
import * as geometry from "/src/geometry/index.ts";
import { Seams } from "/src/geometry/seams.ts";
import { createPhysics } from "/src/physics/index.ts";
const before = { ...oldGeometry, createPhysics: createOldPhysics, createSeams: () => new OldSeams() };
const now = { ...geometry, createPhysics, createSeams: () => new Seams() };
const total = (frames) => frames.filter((f) => f.cuts).map((f) => STAGES.reduce((s, stage) => s + f[stage], 0));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const play = (scene) => {
  const times = [[], []];
  const wrong = [];
  let cuts = 0;
  for (let round = 0; round < 3; round++) for (const mould of MOULDS) {
    const [a, b] = [before, now].map((engine) => { const bench = new Bench(engine); SCENES[scene](bench, mould); return bench; });
    if (round === 0) { wrong.push(...differences(a, b).map((text) => mould + ": " + text)); cuts += a.results.filter(Boolean).length; }
    else [a, b].forEach((bench, i) => times[i].push(...total(bench.frames)));
  }
  return { cuts, before: mean(times[0]), now: mean(times[1]), wrong };
};
const results = Object.fromEntries(["slice", "tear", "smash"].map((scene) => [scene, play(scene)]));
globalThis.report(JSON.stringify(results));`;

const { output } = await build({
  configFile: false, root, logLevel: "warn",
  plugins: [{ name: "entry", enforce: "pre", resolveId: (id) => (id === "virtual:entry" ? "\0entry.js" : id.startsWith("/bench/") || id.startsWith("/src/") ? join(root, id) : null), load: (id) => (id === "\0entry.js" ? ENTRY : null) }],
  build: { write: false, target: "es2023", modulePreload: false, rolldownOptions: { input: "virtual:entry" } },
});
const code = output.find((chunk) => chunk.type === "chunk").code;
/** The shell has no `atob`, which unpacks the compiled code. */
const SHELL = `
globalThis.report = print;
globalThis.atob ??= (text) => {
  const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const value = new Map([...digits].map((c, i) => [c, i]));
  let out = "", bits = 0, count = 0;
  for (const c of text) {
    if (c === "=") break;
    bits = ((bits << 6) | value.get(c)) & 0xffffff;
    count += 6;
    if (count >= 8) out += String.fromCharCode((bits >> (count -= 8)) & 255);
  }
  return out;
};
`;

const folder = mkdtempSync(join(tmpdir(), "jelly-lab-engines-"));
await takeTurn();
const found = {};
writeFileSync(join(folder, "play.mjs"), SHELL + code);
found.JavaScriptCore = JSON.parse(execFileSync(JSC, ["-m", join(folder, "play.mjs")], { encoding: "utf8" }).trim().split("\n").at(-1));
if (existsSync(FIREFOX)) {
  found.Firefox = await new Promise((done) => {
    const page = `<!doctype html><script>
      globalThis.report = (text) => fetch("/report", { method: "POST", body: text });
      addEventListener("error", (event) => report(JSON.stringify({ error: event.message })));
    </script><script type="module" src="/play.js"></script>`;
    const server = createServer(async (request, response) => {
      if (request.method === "POST") {
        let body = "";
        for await (const part of request) body += part;
        response.end();
        browser.kill();
        server.close();
        return done(JSON.parse(body));
      }
      const isCode = request.url === "/play.js";
      response.writeHead(200, {
        "Content-Type": isCode ? "text/javascript" : "text/html", "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp",
      });
      response.end(isCode ? code : page);
    });
    let browser;
    server.listen(0, "127.0.0.1", () => {
      browser = spawn(FIREFOX, ["--headless", "--no-remote", "--profile", folder, `http://127.0.0.1:${server.address().port}/`], { stdio: "ignore" });
    });
  });
}
const rows = {};
for (const [name, scenes] of Object.entries(found)) {
  if (scenes.error) console.log(`${name}: ${scenes.error}`);
  else for (const [scene, { cuts, before, now, wrong }] of Object.entries(scenes)) {
    rows[`${name} ${scene}`] = { cuts, "frame before": +before.toFixed(1), "frame now": +now.toFixed(1), speedup: +(before / now).toFixed(2), pieces: wrong.length ? `${wrong.length} differ` : "identical" };
    for (const text of wrong.slice(0, 3)) console.log(`${name}, ${scene}, ${text}`);
  }
}
console.log("Mean of the frames in which something is cut, milliseconds.");
console.table(rows);
await new Promise((done) => setTimeout(done, 1000));
rmSync(folder, { recursive: true, force: true });
process.exit(0);
