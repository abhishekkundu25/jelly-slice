// Usage: node scripts/arena.mjs <play.mjs> [--shots 30,60] [--out folder] [--size 1440x900] [--port 5301] [--browser chrome|webkit]
// Plays a script of tosses and strokes in the arena, frame by frame in a headless browser, and takes pictures. See docs/arena.md.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, webkit } from "./silent.mjs";
import { createServer } from "vite";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const shots = option("--shots", "").split(",").filter(Boolean).map(Number), out = resolve(option("--out", ".arena"));
const [width, height] = option("--size", "1440x900").split("x").map(Number), port = Number(option("--port", 5301));
const kind = option("--browser", "chrome");
const { default: play } = await import(resolve(args[0]));

const server = await createServer({ root: resolve(import.meta.dirname, ".."), server: { port, strictPort: true }, logLevel: "silent" });
await server.listen();
const browser = kind === "webkit" ? await webkit.launch() : await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (error) => console.log("error:", error.stack));
  const said = new Set();
  page.on("console", (message) => {
    const text = message.text().slice(0, 1500);
    if (["error", "warning"].includes(message.type()) && !said.has(text)) said.add(text), console.log(text);
  });
  await page.goto(`http://localhost:${port}/arena.html`);
  await page.waitForFunction(() => window.page, null, { timeout: 60000 });
  await page.evaluate(() => window.page.ready);
  const half = await page.evaluate(() => window.arena.half);
  const { frames, at } = play(half);
  mkdirSync(out, { recursive: true });
  const events = [];
  for (let frame = 0; frame < frames; frame++) {
    const now = at(frame) ?? {};
    events.push(...(await page.evaluate(([{ commands = [], strokes = [], dt = 1 / 60 }]) => new Promise((done) => requestAnimationFrame(() => {
      for (const command of commands) window.arena.do(command);
      for (const [phase, spot] of strokes) window.arena.stroke(phase, spot);
      const events = window.page.frame(dt);
      setTimeout(() => done([...events]), 4);
    })), [now])).map((event) => ({ frame, ...event })));
    if (shots.includes(frame)) await page.screenshot({ path: `${out}/${String(frame).padStart(4, "0")}.png` });
  }
  for (const event of events) if (event.kind !== "blade") console.log(JSON.stringify(event, (_, v) => (typeof v === "number" ? +v.toFixed(2) : v)));
} finally {
  await browser.close();
  await server.close();
}
