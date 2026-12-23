// Usage: node bench/frame-lag.mjs [variant ...]      after node bench/frame.mjs idle --of 0f2609c,now
// Counts the frames from a touch to the first picture in which the jelly has answered, in builds that bench/frame.mjs has
// left behind. 0 means the picture of the very frame that the pointer event came before.
import { createReadStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const PORT = 5197;
const folder = join(resolve(import.meta.dirname, ".."), ".builds/offload");
const variants = process.argv.length > 2 ? process.argv.slice(2) : ["0f2609c", "now"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((request, response) => {
  const path = join(folder, new URL(request.url, "http://localhost").pathname);
  if (!path.startsWith(folder) || !existsSync(path)) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(response);
});
await new Promise((done) => server.listen(PORT, "127.0.0.1", done));

/** Plays in the page. The app asks for its next frame first, so a callback registered after it runs after its picture. */
async function play() {
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  while (!window.lab) await frame();
  const { lab } = window;
  let state = 11;
  Math.random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  Element.prototype.setPointerCapture = () => {};
  const X = innerWidth / 2, Y = innerHeight / 2;
  const pointer = (type, x, y) => document.querySelector("#scene").dispatchEvent(
    new PointerEvent(type, { pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y, bubbles: true }));
  const click = (name) => (document.querySelector(`[aria-label="${name}"]`) ?? [...document.querySelectorAll("button")].find((b) => b.textContent.includes(name))).click();
  const drawn = () => [...lab.pieces.values()].map((piece) => piece.surface.position.slice());
  const moved = (a) => {
    const b = drawn();
    return a.length !== b.length || a.some((list, i) => list.length !== b[i].length || list.some((x, k) => Math.abs(x - b[i][k]) > 1e-7));
  };
  const rest = async () => {
    click("New jelly");
    for (let quiet = 0; quiet < 5;) {
      await frame();
      quiet = [...lab.pieces.values()].every((piece) => piece.state.velocity.every((v) => v === 0)) ? quiet + 1 : 0;
    }
  };
  /** Frames until `answered`, with `act` before each of them. */
  const count = async (act, answered) => {
    for (let i = 0; i < 200; i++) {
      act(i);
      await frame();
      if (answered(i)) return i;
    }
    return NaN;
  };
  const out = {};
  const tools = { hand: "Grab", poke: "Poke", slice: "Slice", hammer: "Smash", spatula: "Lift" };
  for (const [tool, name] of Object.entries(tools)) {
    click(name);
    await rest();
    pointer("pointermove", X, Y - 40);
    for (let i = 0; i < 30; i++) await frame();
    if (tool === "slice") {
      const pieces = [];
      const cut = await count(
        (i) => i === 0 ? pointer("pointerdown", X, Y - 190) : pointer("pointermove", X - i, Y - 190 + 18 * i),
        () => { pieces.push(lab.pieces.size); return lab.pieces.size > 1 && lab.physics.weldCount === 0; },
      );
      out["slice: first cut"] = pieces.findIndex((n) => n > 1);
      out["slice: halves let go"] = cut;
      pointer("pointerup", X, Y + 200);
      continue;
    }
    const before = drawn();
    pointer("pointerdown", X, Y - 40);
    out[`${tool}: jelly moves`] = await count((i) => pointer("pointermove", X + 12 * (i + 1), Y - 40), () => moved(before));
    if (tool === "hand") {
      const torn = await count((i) => pointer("pointermove", X + 12 + 16 * i, Y - 40 - 9 * i), () => lab.pieces.size > 1);
      out["hand: torn in two"] = torn;
    }
    if (tool === "hammer") {
      pointer("pointerup", X, Y);
      let most = 1, last = 0;
      for (let i = 0; i < 60; i++) { await frame(); if (lab.pieces.size > most) { most = lab.pieces.size; last = i; } }
      out["hammer: last cut"] = last;
      out["hammer: pieces"] = most;
    }
    pointer("pointerup", X, Y);
    for (let i = 0; i < 30; i++) await frame();
  }
  return out;
}

const table = {};
for (const variant of variants) {
  const browser = await chromium.launch({ channel: "chrome", headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => console.log(`${variant}: ${e.stack}`));
  await page.goto(`http://127.0.0.1:${PORT}/${variant}/index.html`);
  await page.waitForTimeout(1500);
  for (const [name, frames] of Object.entries(await page.evaluate(play))) (table[name] ??= {})[variant] = frames;
  await browser.close();
}
server.close();
console.table(table);
