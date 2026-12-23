// Usage: node scripts/round.mjs [--who good] [--seed 1000] [--size 1440x900] [--at start+0.3,ending+0.5,end+0.2] [--rush 1] [--out folder] [--port 5301]
// Lets a player made of code play the whole game headless, frame by frame, and takes pictures around a time without gravity:
// so many real seconds after its start, after the warning of its end, and after its end.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";

const args = process.argv.slice(2), option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const who = option("--who", "good"), seed = +option("--seed", 1000), port = +option("--port", 5301), out = resolve(option("--out", ".arena/round")), rush = +option("--rush", 1);
const [width, height] = option("--size", "1440x900").split("x").map(Number);
const wanted = option("--at", "start+0.3,start+2,ending+0,ending+0.8,ending+1.5,end+0.2").split(",").map((text) => ({ phase: text.split("+")[0], after: Number(text.split("+")[1]) }));

const server = await createServer({ root: resolve(import.meta.dirname, ".."), server: { port, strictPort: true }, logLevel: "silent" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] });
try {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (error) => console.log("error:", error.stack));
  await page.goto(`http://localhost:${port}/?driven`);
  await page.waitForFunction(() => performance.getEntriesByName("ready").length > 0, null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(async ([who, seed]) => {
    const [{ asFlat }, { createPlayer, SKILLS }, { random }] = await Promise.all(["/src/arena/discs.ts", "/src/game/players.ts", "/src/game/random.ts"].map((path) => import(path)));
    const { arena, rules, flow, ui, page } = window, FRAME = 1 / 60;
    const player = createPlayer(SKILLS[who], random(seed, 7));
    ui.leave();
    flow.scene = "play";
    rules.start("main", seed, arena.half);
    // The adapter looks at the arena, but the page is what goes on.
    const view = asFlat(new Proxy(arena, { get: (of, name) => (name === "step" ? (dt) => page.frame(dt) : name === "stroke" ? page.stroke : typeof of[name] === "function" ? of[name].bind(of) : of[name]) }));
    window.rushes = [];
    window.clock = 0;
    /** Goes on until so many seconds after a phase of a rush, or for one frame. */
    window.goOn = () => {
      player.play(view, FRAME);
      const happened = view.step(FRAME), answer = rules.step(FRAME, happened);
      for (const command of answer.commands) if (command.kind !== "clear") arena.do(command);
      page.show.hear(answer.events, 0);
      ui.hear([...happened, ...answer.events]);
      ui.frame(FRAME, FRAME);
      window.clock += FRAME;
      for (const event of answer.events) if (event.kind === "rush") window.rushes.push({ phase: event.phase, at: window.clock });
    };
    window.until = (phase, number, after) => {
      for (let i = 0; i < 60 * 240; i++) {
        const found = window.rushes.filter((one) => one.phase === phase)[number - 1];
        if (found && window.clock >= found.at + after - 1e-6) return true;
        window.goOn();
      }
      return false;
    };
  }, [who, seed]);
  mkdirSync(out, { recursive: true });
  for (const [i, { phase, after }] of wanted.entries()) {
    const there = await page.evaluate(([phase, number, after]) => new Promise((done) => requestAnimationFrame(() => done(window.until(phase, number, after)))), [phase, rush, after]);
    if (!there) throw new Error("the round ended before that");
    await page.screenshot({ path: `${out}/${String(i).padStart(2, "0")}-${phase}+${after}.png` });
    const { pieces, whole } = await page.evaluate(() => ({ pieces: [...window.arena.pieces.values()].filter(({ share }) => share < 1).length, whole: [...window.arena.pieces.values()].filter(({ share }) => share === 1).length }));
    console.log(`${phase}+${after}: ${whole} whole, ${pieces} pieces`);
  }
} finally {
  await browser.close();
  await server.close();
}
