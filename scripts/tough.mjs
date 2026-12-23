// Usage: node scripts/tough.mjs [fingers] [trouble] [old] [net] [rest] [slow] [--in chrome|webkit|firefox] [--no-build] [--port 5314]
// Tries what goes wrong on real phones, headless: palms and lost fingers, a GPU or a thread that goes away, old browsers, lost
// files and nets, new versions, heat, slow machines. Prints "ok" or "BROKEN" for each, and fails if anything is broken.
// Fingers, heat and slow machines need Chrome, because only that can be told to have them.
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { chromium, firefox, webkit } from "./silent.mjs";
import { build } from "vite";

const args = process.argv.slice(2), option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const browserName = option("--in", "chrome"), port = +option("--port", 5314), isBuilt = args.includes("--no-build"), wanted = args.filter((name) => !name.startsWith("--"));
const root = resolve(import.meta.dirname, ".."), folders = { open: join(root, ".arena/open"), live: join(root, ".arena/live"), next: join(root, ".arena/next") }, URL_ = `http://localhost:${port}/`;

if (!isBuilt) {
  const make = (outDir, plugins = []) => build({ root, plugins, logLevel: "error", build: { outDir, emptyOutDir: true } });
  await make(folders.live);
  // A version after that, which differs in its page.
  await make(folders.next, [{ name: "next", transformIndexHtml: (html) => html.replace("<html", '<html data-next=""') }]);
  // With `arena`, `flow` and `page` in the window, as when developing.
  process.env.NODE_ENV = "development";
  await make(folders.open);
}

/** What the server does wrong at the moment. */
const net = { folder: folders.open, fails: () => false, hangs: false, isDown: false };
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url, URL_), path = join(net.folder, pathname === "/" ? "index.html" : pathname);
  if (net.hangs) return;
  if (net.isDown) return response.writeHead(503).end();
  if (net.fails(pathname) || !path.startsWith(net.folder) || !existsSync(path)) return response.writeHead(404).end();
  // As hosts do it, so a browser may keep an old page for ten minutes.
  response.writeHead(200, { "Content-Type": types[extname(path)] ?? "application/octet-stream", "Content-Encoding": "gzip", "Cache-Control": "max-age=600" }).end(gzipSync(readFileSync(path)));
});
await new Promise((done) => server.listen(port, done));
const browser = await { chrome: () => chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] }), webkit: () => webkit.launch(), firefox: () => firefox.launch() }[browserName]();

let broken = 0;
function say(ok, what, more = "") {
  if (!ok) broken++;
  console.log(`  ${ok ? "ok    " : "BROKEN"} ${what}${more === "" ? "" : `: ${more}`}`);
}
const wait = (page, time) => page.waitForTimeout(time);
const isReady = (page, time = 15000) => page.waitForFunction(() => performance.getEntriesByName("ready").length > 0, null, { timeout: time }).then(() => true, () => false);
async function open({ before = [], query = "", isWaiting = true, ...context } = {}) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...context })).newPage();
  page.errors = [];
  page.on("pageerror", ({ message }) => page.errors.push(message));
  for (const one of before) await page.addInitScript(one);
  await page.goto(URL_ + query);
  if (isWaiting) await isReady(page);
  return page;
}
const close = (page) => page.context().close();
/** In a round, after what starts it. */
async function begin(options) {
  const page = await open(options);
  await page.evaluate(() => window.page.ready);
  await page.keyboard.press("Enter");
  await wait(page, 1300);
  return page;
}
const stateOf = (page) => page.evaluate(() => ({ scene: flow.scene, halted: flow.halted, time: arena.time }));
const seesNothing = (page) => page.evaluate(() => {
  const canvas = document.querySelector("#scene"), gl = canvas.getContext("webgl2"), pixel = new Uint8Array(4 * canvas.width);
  window.page.frame(0);
  gl.readPixels(0, Math.round(canvas.height / 2), canvas.width, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  return !pixel.some((value, i) => i % 4 < 3 && value > 8);
});

const parts = {
  /** Real touches, against three jellies that hang one above the other. */
  async fingers() {
    const page = await open({ query: "?driven" }), session = await page.context().newCDPSession(page);
    await page.evaluate(async () => {
      await window.page.ready;
      let id = 5000;
      window.cuts = (frames) => Array.from({ length: frames }, () => window.page.frame(1 / 60)).flat().filter(({ kind }) => kind === "cut").length;
      window.hang = () => {
        arena.do({ kind: "clear" });
        arena.do({ kind: "gravity", on: false });
        for (const y of [0.55, -0.05, -0.6]) {
          const at = { x: 0, y: -y * arena.half.y };
          arena.do({ kind: "toss", toss: { id: id++, mould: "cube", flavour: "lime", liquid: null, size: 0.8, spin: 0, from: at, peak: at, hazard: false, delay: 0 } });
        }
        window.cuts(40);
      };
    });
    const [LOW, MIDDLE, HIGH] = [655, 400, 170], WAY = [80, 125, 170, 215, 260, 305, 350];
    let made = 0;
    const touch = async (type, ...points) => {
      await session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
      made += await page.evaluate(() => cuts(1));
    };
    async function swipe(id, y, others = []) {
      await touch("touchStart", ...others, [id, 40, y]);
      for (const x of WAY) await touch("touchMove", ...others, [id, x, y]);
      await touch("touchEnd", [id, 350, y]);
    }
    async function check(what, want, act) {
      await page.evaluate(() => hang());
      made = 0;
      await act();
      made += await page.evaluate(() => cuts(3));
      say(made === want, what, `${made} cuts of ${want}`);
    }
    const thumb = [9, 20, 760];
    await check("a swipe", 1, () => swipe(1, MIDDLE));
    await check("a thumb rests on the screen while another finger swipes twice", 2, async () => {
      await touch("touchStart", thumb);
      await wait(page, 200);
      await swipe(1, MIDDLE, [thumb]);
      await swipe(1, HIGH, [thumb]);
      await touch("touchEnd", thumb);
    });
    await check("a palm lands in the middle of a cut", 1, async () => {
      await touch("touchStart", [1, 40, MIDDLE]);
      await touch("touchMove", [1, 80, MIDDLE]);
      await touch("touchStart", [1, 80, MIDDLE], [2, 200, 800]);
      for (const x of WAY) await touch("touchMove", [1, x, MIDDLE], [2, 200, 800]);
      await touch("touchEnd", [1, 350, MIDDLE], [2, 200, 800]);
    });
    await check("two thumbs in turn, the second before the first has left", 2, async () => {
      await touch("touchStart", [1, 40, MIDDLE]);
      for (const x of WAY) await touch("touchMove", [1, x, MIDDLE]);
      await touch("touchStart", [1, 350, MIDDLE], [2, 350, HIGH]);
      await touch("touchEnd", [1, 350, MIDDLE]);
      for (const x of [...WAY].reverse()) await touch("touchMove", [2, x, HIGH]);
      await touch("touchEnd", [2, 80, HIGH]);
    });
    await check("the browser takes a finger away, and says that it was at 0, 0", 1, async () => {
      await touch("touchStart", [1, 330, LOW + 100]);
      await page.evaluate(() => addEventListener("pointercancel", (event) => {
        event.stopImmediatePropagation();
        document.querySelector("#scene").dispatchEvent(new PointerEvent("pointercancel", { pointerId: event.pointerId, pointerType: "touch" }));
      }, { capture: true, once: true }));
      await touch("touchCancel");
      await swipe(1, MIDDLE);
    });
    await check("nobody says that a finger was lifted", 2, async () => {
      await page.evaluate(() => {
        window.eat = (event) => event.stopImmediatePropagation();
        addEventListener("pointerup", eat, { capture: true });
      });
      await swipe(1, MIDDLE);
      await page.evaluate(() => removeEventListener("pointerup", eat, { capture: true }));
      await swipe(2, HIGH);
    });
    await close(page);
  },

  async trouble() {
    let page = await begin(), before = await stateOf(page);
    await page.evaluate(() => (window.gpu = document.querySelector("#scene").getContext("webgl2").getExtension("WEBGL_lose_context")).loseContext());
    await wait(page, 300);
    say((await stateOf(page)).halted === "paused", "it pauses when the GPU is gone");
    await page.evaluate(() => gpu.restoreContext());
    await wait(page, 500);
    say(!(await seesNothing(page)), "there is a picture when it is back");
    await page.keyboard.press("Escape");
    await wait(page, 1500);
    say((await stateOf(page)).time > before.time, "and the round goes on");
    await page.evaluate(() => ((window.isOld = true), gpu.loseContext()));
    await wait(page, 6000);
    say(await page.evaluate(() => !window.isOld), "the page is loaded again when the GPU never comes back");
    await close(page);

    page = await begin();
    before = await stateOf(page);
    const hide = (on) => page.evaluate((on) => {
      Object.defineProperty(document, "hidden", { get: () => on, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, on);
    await hide(true);
    await wait(page, 200);
    say((await stateOf(page)).halted === "paused", "it pauses when it cannot be seen");
    await hide(false);
    await page.keyboard.press("Escape");
    await wait(page, 200);
    // Somebody plays with the blade while it counts.
    await page.evaluate(() => {
      const { frame } = window.page;
      window.made = 0;
      window.page.frame = (...times) => {
        const events = frame(...times);
        window.made += events.filter(({ kind }) => kind === "cut").length;
        return events;
      };
    });
    await page.mouse.move(40, 100);
    await page.mouse.down();
    for (let i = 0; i < 40; i++) await page.mouse.move(i % 2 ? 40 : 350, 100 + 16 * i);
    await wait(page, 1300);
    say((await page.evaluate(() => window.made)) === 0 && (await stateOf(page)).halted === "no", "waving while it counts cuts nothing");
    await page.mouse.up();
    before = await stateOf(page);
    await page.evaluate(() => {
      const next = requestAnimationFrame;
      let frames = 0;
      window.requestAnimationFrame = (then) => next((now) => then(now + (++frames < 5 ? 0 : frames < 40 ? 600_000 : -5000)));
    });
    await wait(page, 1500);
    const went = (await stateOf(page)).time - before.time;
    say(went > 0 && went < 1.8, "the clock jumps to and fro", `${went.toFixed(1)} s in 1.5`);
    for (let i = 0; i < 40; i++) await page.setViewportSize({ width: 500 + 7 * i, height: 800 - 5 * i });
    await page.setViewportSize({ width: 1, height: 1 });
    await page.setViewportSize({ width: 844, height: 390 });
    await wait(page, 300);
    say(!(await seesNothing(page)) && page.errors.length === 0 && (await page.evaluate(() => document.querySelector("#scene").getBoundingClientRect().width)) === 844, "the window changes all the time", page.errors.join());
    await page.evaluate(() => (arena.step = () => { throw new Error("for good"); }));
    if ((await stateOf(page)).halted !== "no") await page.keyboard.press("Escape");
    await wait(page, 3000);
    say(await page.evaluate(() => !!document.querySelector(".sorry")), "there is a way out when every frame fails");
    await close(page);

    page = await begin({ before: [() => {
      const { Worker } = window;
      window.threads = [];
      window.Worker = class extends Worker {
        constructor(...all) {
          super(...all);
          threads.push(this);
        }
      };
    }] });
    await page.evaluate(async () => {
      const at = { x: 0, y: 1 }, sleep = (time) => new Promise((done) => setTimeout(done, time));
      arena.do({ kind: "gravity", on: false });
      arena.do({ kind: "toss", toss: { id: 9000, mould: "cube", flavour: "lime", liquid: "honey", size: 1, spin: 0, from: at, peak: at, hazard: false, delay: 0 } });
      await sleep(400);
      for (const [phase, x] of [["start", -4], ["move", 4], ["end", 4]]) window.page.stroke(phase, { x, y: 1 });
      await sleep(200);
      window.wasAway = arena.liquids.isAway;
      for (const thread of threads) thread.terminate();
    });
    before = await stateOf(page);
    await wait(page, 3000);
    say(await page.evaluate(() => wasAway && !arena.liquids.isAway) && (await stateOf(page)).time - before.time > 2, "the thread of the liquid dies, and the game goes on");
    await close(page);
  },

  /** What a browser may not have. It has to run, or to say that it cannot. */
  async old() {
    const without = {
      "coalesced events": [true, () => delete PointerEvent.prototype.getCoalescedEvents],
      "OffscreenCanvas": [true, () => delete window.OffscreenCanvas],
      "worklets": [true, () => delete BaseAudioContext.prototype.audioWorklet],
      "sound": [true, () => delete window.AudioContext],
      "threads that answer": [true, () => (window.Worker = class { postMessage() {} terminate() {} })],
      "storage": [true, () => Object.defineProperty(window, "localStorage", { get() { throw new Error("forbidden"); } })],
      "room in the storage": [true, () => (Storage.prototype.setItem = () => { throw new Error("full"); })],
      "targets with more than 8 bits": [false, () => {
        const { getExtension } = WebGL2RenderingContext.prototype;
        WebGL2RenderingContext.prototype.getExtension = function (name) { return name.includes("float") ? null : getExtension.call(this, name); };
      }],
      "WebGL 2": [false, () => {
        const { getContext } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.getContext = function (name, ...rest) { return name === "webgl2" ? null : getContext.call(this, name, ...rest); };
      }],
      "SIMD": [false, () => (WebAssembly.Module = class { constructor() { throw new Error("no SIMD"); } })],
      "anything since 2021": [false, () => delete Array.prototype.at],
    };
    for (const [name, [runs, take]] of Object.entries(without)) {
      const page = await open({ before: [take], isWaiting: false });
      await page.waitForFunction(() => performance.getEntriesByName("ready").length > 0 || document.querySelector("#loading p")?.textContent, null, { timeout: 15000 }).catch(() => {});
      const text = await page.evaluate(() => document.querySelector("#loading p")?.textContent ?? "");
      const does = await page.evaluate(() => performance.getEntriesByName("ready").length > 0) && !(await seesNothing(page));
      say(runs ? does : !does && text.includes("recent browser"), `without ${name}`, does ? "plays" : text || "shows nothing");
      await close(page);
    }
  },

  async net() {
    net.folder = folders.live;
    for (const [name, file] of [["the script", /index-.*js/], ["the style", /css/]]) {
      let lost = 0;
      net.fails = (path) => file.test(path) && lost++ === 0;
      let page = await open({ serviceWorkers: "block", isWaiting: false });
      await wait(page, 4000);
      say(await isReady(page, 1000), `${name} is lost once`);
      await close(page);
      net.fails = (path) => file.test(path);
      page = await open({ serviceWorkers: "block", isWaiting: false });
      await wait(page, 6000);
      say(await page.evaluate(() => document.querySelector("#loading p")?.textContent.includes("did not arrive")), `${name} is lost for good, and the page says so`);
      net.fails = () => false;
      await page.mouse.click(200, 300);
      await wait(page, 500);
      say(await isReady(page), "a tap tries again");
      await close(page);
    }
    net.fails = (path) => /worker|player/.test(path);
    let page = await open({ serviceWorkers: "block" });
    say(await isReady(page, 1000), "no thread can be loaded");
    await close(page);
    net.fails = () => false;

    page = await open({ before: [() => {
      const { performance } = window, now = performance.now.bind(performance);
      window.skipped = 0;
      performance.now = () => now() + skipped;
    }] });
    const isNext = () => page.evaluate(() => "next" in document.documentElement.dataset);
    const settled = () => page.evaluate(async () => {
      const { active } = await navigator.serviceWorker.ready;
      for (let i = 0; i < 50 && active.state !== "activated"; i++) await new Promise((done) => setTimeout(done, 100));
    });
    const turn = (hidden, skipped) => page.evaluate(([hidden, skipped]) => {
      window.skipped = skipped;
      Object.defineProperty(document, "hidden", { get: () => hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, [hidden, skipped]).catch(() => {});
    await settled();
    net.folder = folders.next;
    await turn(false, 700_000);
    await wait(page, 2500);
    await turn(true, 700_000);
    await wait(page, 1500);
    say((await isReady(page)) && (await isNext()), "a page that stays open for weeks gets the new version");
    await settled();
    net.folder = folders.live;
    await page.goto(URL_);
    say((await isReady(page)) && !(await isNext()), "a visit gets the newest page, whatever the browser has kept");
    await wait(page, 2000);
    await settled();
    net.isDown = true;
    await page.goto(URL_);
    say(await isReady(page), "the server is down");
    net.isDown = false;
    net.hangs = true;
    const start = Date.now();
    await page.goto(URL_);
    say(await isReady(page), "the net hangs", `${Date.now() - start} ms`);
    net.hangs = false;
    await close(page);
    net.folder = folders.open;
  },

  /** How often it draws where nobody plays. The work itself says little, because a calm computer slows its clock down. */
  async rest() {
    const page = await open();
    await page.evaluate(() => {
      const { frame } = window.page, next = requestAnimationFrame;
      window.pictures = window.later = 0;
      window.page.frame = (...times) => (window.pictures++, frame(...times));
      window.requestAnimationFrame = (then) => next((now) => then(now + later));
    });
    const count = async () => {
      await page.evaluate(() => (window.pictures = 0));
      await wait(page, 2000);
      return (await page.evaluate(() => pictures)) / 2;
    };
    await wait(page, 9000);
    const alone = await count();
    say(alone > 20 && alone < 35, "a title that nobody touches", `${alone} pictures a second`);
    await page.evaluate(() => (window.later = 130_000));
    await wait(page, 200);
    say((await count()) === 0, "and none after two minutes");
    await page.evaluate(() => (window.later = 0));
    await page.mouse.move(100, 300);
    say((await count()) > 50, "a touch wakes it");
    await page.keyboard.press("Enter");
    await wait(page, 600);
    await page.keyboard.press("Escape");
    await wait(page, 200);
    say((await count()) === 0, "none in a pause");
    await close(page);
  },

  /** A page slowed six times, and a GPU that needs so many milliseconds for a picture of full size. */
  async slow() {
    const paced = (page) => page.evaluate(async () => {
      let frames = 0, isOn = true;
      const tick = () => (frames++, isOn && requestAnimationFrame(tick)), time = arena.time;
      requestAnimationFrame(tick);
      await new Promise((done) => setTimeout(done, 3000));
      isOn = false;
      return { rate: Math.round(frames / 3), went: (arena.time - time) / 3 };
    });
    let page = await begin();
    const usual = await paced(page), session = await page.context().newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    const six = await paced(page);
    say(six.rate > 50, "a processor six times slower", `${six.rate} pictures a second`);
    await close(page);
    for (const [cost, least] of [[45, 50], [90, 38], [170, 20]]) {
      page = await open();
      await page.evaluate((cost) => {
        const { frame } = window.page, canvas = document.querySelector("#scene"), gl = canvas.getContext("webgl2"), { viewport } = gl;
        let size = 0;
        gl.viewport = (x, y, width, height) => {
          if (width < canvas.width) size = Math.max(size, width / canvas.width);
          viewport.call(gl, x, y, width, height);
        };
        window.page.frame = (...times) => {
          size = 0;
          const events = frame(...times), end = performance.now() + cost * (size * size + 0.05);
          while (performance.now() < end);
          return events;
        };
      }, cost);
      await wait(page, 6000);
      await page.keyboard.press("Enter");
      await wait(page, 1000);
      const { rate, went } = await paced(page);
      say(rate >= least, `a GPU that needs ${cost} ms`, `${rate} pictures a second after 6 s, the game at ${Math.round((100 * went) / usual.went)}% of its pace`);
      await close(page);
    }
  },
};

const only = { fingers: "chrome", rest: "chrome", slow: "chrome" };
try {
  for (const [name, part] of Object.entries(parts)) {
    if (wanted.length ? !wanted.includes(name) : only[name] && only[name] !== browserName) continue;
    console.log(name);
    await part();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
if (broken) console.log(`${broken} broken`);
process.exitCode = broken ? 1 : 0;
