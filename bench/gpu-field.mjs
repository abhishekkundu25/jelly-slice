// Usage: node bench/gpu-field.mjs <check|speed|shots folder> [--json]
//   check  jellies of the running page against the frozen reference, while a mouse strokes and hits the field
//   speed  time per frame at 1440x900 with two pixels per point, for motion alone, drawing alone, and both
//   shots  pictures of the page
// Builds field.html to .builds/webgpu and drives it in a headless Chrome. Holds the lock while it runs.
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { takeTurn } from "./lock.ts";
import { EDGE, MOULDS } from "../src/field/layout.ts";
import { createMould } from "../src/geometry/index.ts";

const PORT = 5181;
const json = process.argv.includes("--json");
const [part, folder] = process.argv.slice(2);
const tiny = (x) => x.toExponential(1);
const round = (x) => +x.toFixed(2);

function show(title, rows) {
  if (json) return;
  console.log(`\n${title}`);
  console.table(rows);
}

/** The frozen reference on a smaller table. It is loaded with another radius, and its files stay as they are. */
async function loadReference() {
  registerHooks({
    load(url, context, next) {
      const loaded = next(url, context);
      if (!url.endsWith("bench/reference/physics/index.ts")) return loaded;
      const source = String(loaded.source), small = source.replace("const EDGE = 6.2;", `const EDGE = ${EDGE};`);
      if (small === source) throw new Error("The reference has no edge where it is expected");
      return { ...loaded, source: small };
    },
  });
  return (await import("./reference/physics/index.ts")).createPhysics;
}

/** Runs in the page: keeps every frame of some jellies, from the next fall on. */
function record({ frames, each }) {
  const { device, scene } = window.field;
  const first = scene.homes.slice(0, scene.wanted);
  // Of each mould the ones that stand nearest, where the mouse goes, and one far behind.
  const jellies = scene.fields.flatMap((_, mould) => {
    const own = [...first.keys()].filter((i) => first[i].mould === mould);
    return [...own.slice(0, each - 1), own.at(-1)];
  });
  const histories = jellies.map((i) => device.createBuffer({
    size: scene.fields[first[i].mould].stateSize * frames, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  }));
  const events = jellies.map(() => []);
  let frame = 0;
  const { step } = scene;
  scene.onEvent = ({ jelly, ...event }) => events[jellies.indexOf(jelly)]?.push({ frame, ...event });
  scene.dropAll();
  scene.step = (encoder) => {
    step(encoder);
    if (frame < frames) {
      jellies.forEach((i, j) => {
        const { mould, slot } = first[i], field = scene.fields[mould];
        field.copy(encoder, slot, histories[j], field.stateSize * frame);
      });
    }
    frame++;
  };
  const text = (floats) => new Promise((done) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.readAsDataURL(new Blob([floats]));
  });
  window.recording = {
    count: jellies.length, isDone: () => frame >= frames,
    async read(j) {
      const { mould } = first[jellies[j]], field = scene.fields[mould];
      await histories[j].mapAsync(GPUMapMode.READ);
      const data = new Float32Array(histories[j].getMappedRange()), words = field.stateSize / 4;
      const nodes = field.plan.body.nodeCount;
      const positions = new Float32Array(3 * nodes * frames);
      for (let f = 0; f < frames; f++) positions.set(field.decode(data.subarray(words * f, words * (f + 1))).position, 3 * nodes * f);
      histories[j].destroy();
      return { jelly: jellies[j], mould, events: events[j], positions: await text(positions) };
    },
  };
}

/** Largest and root mean square distance of nodes, over all frames. */
function compare(a, b) {
  let most = 0, sum = 0;
  for (let o = 0; o < a.length; o += 3) {
    const square = (a[o] - b[o]) ** 2 + (a[o + 1] - b[o + 1]) ** 2 + (a[o + 2] - b[o + 2]) ** 2;
    if (!(square <= most)) most = square;
    sum += square;
  }
  return { max: Math.sqrt(most), rms: Math.sqrt(sum / (a.length / 3)) };
}

/** How far the skin of a jelly gets from its home, along the table. */
function reachOf({ lattice, embedding }, track) {
  const words = lattice.nodeRest.length;
  let square = 0;
  for (let at = 0; at < track.length; at += words) {
    for (let v = 0; v < embedding.cell.length; v += 5) {
      const [u, vv, w] = embedding.uvw.subarray(3 * v, 3 * v + 3);
      let x = 0, z = 0;
      for (let k = 0; k < 8; k++) {
        const weight = (k & 1 ? u : 1 - u) * (k & 2 ? vv : 1 - vv) * (k & 4 ? w : 1 - w), node = lattice.cells[8 * embedding.cell[v] + k];
        x += weight * track[at + 3 * node];
        z += weight * track[at + 3 * node + 2];
      }
      square = Math.max(square, x * x + z * z);
    }
  }
  return Math.sqrt(square);
}

const PARTS = {
  async check(page) {
    const createPhysics = await loadReference();
    const FRAMES = 300;
    await page.evaluate(record, { frames: FRAMES, each: 6 });
    await page.waitForTimeout(1200);
    // A stroke across the front, then two hits.
    await page.mouse.move(250, 640);
    await page.mouse.move(1150, 480, { steps: 40 });
    await page.waitForTimeout(500);
    await page.mouse.click(760, 520);
    await page.waitForTimeout(900);
    await page.mouse.click(420, 420);
    await page.waitForFunction(() => window.recording.isDone());

    /** The same events in the reference. A nudge of the drop shows how sensitive the motion is. */
    const replay = (mould, events, nudge) => {
      const physics = createPhysics();
      const out = [];
      let body;
      for (let frame = 0; frame < FRAMES; frame++) {
        for (const { drop, kick } of events.filter((event) => event.frame === frame)) {
          if (kick) physics.impulse(kick.center, kick.radius, kick.velocity);
          else body = physics.addBody(createMould(MOULDS[mould]), [0, drop, 0], [nudge, nudge, 0]);
        }
        physics.step(1 / 60);
        if (body) out.push(...body.position);
      }
      return Float32Array.from(out);
    };
    const rows = [];
    const count = await page.evaluate(() => window.recording.count);
    for (let j = 0; j < count; j++) {
      const { jelly, mould, events, positions } = await page.evaluate((j) => window.recording.read(j), j);
      const bytes = Buffer.from(positions, "base64");
      const all = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      const reference = replay(mould, events, 0), track = all.subarray(all.length - reference.length);
      const reach = reachOf(createMould(MOULDS[mould]), track);
      rows.push({
        jelly, mould: MOULDS[mould], frames: FRAMES - events[0].frame, kicks: events.length - 1, ...compare(track, reference),
        nudged: compare(replay(mould, events, 1e-4), reference).max, reach,
      });
    }
    show("Jellies of the page against the reference, units", rows.map((r) => ({ ...r, max: tiny(r.max), rms: tiny(r.rms), nudged: tiny(r.nudged), reach: round(r.reach) })));
    return { rows };
  },

  async speed(page) {
    const rows = await page.evaluate(async () => {
      const { device, format, createScene, halt } = window.field;
      halt();
      const scene = await createScene(device, format, 1.6, { maySleep: false });
      const picture = device.createTexture({ size: [2880, 1800], format, usage: GPUTextureUsage.RENDER_ATTACHMENT });
      const run = async (frames, encode) => {
        const begin = performance.now(), jobs = [];
        for (let i = 0; i < frames; i++) {
          const encoder = device.createCommandEncoder();
          encode(encoder);
          device.queue.submit([encoder.finish()]);
          jobs.push(device.queue.onSubmittedWorkDone());
          if (jobs.length > 2) await jobs.shift();
        }
        await Promise.all(jobs);
        return (performance.now() - begin) / frames;
      };
      const step = (encoder) => scene.step(encoder), draw = (encoder) => scene.draw(encoder, picture);
      const both = (encoder) => { step(encoder); draw(encoder); };
      const rows = [];
      for (const count of [1, 200, 400, 600, 800, 1000, 1200, 1400, 1600]) {
        const fall = async () => {
          scene.wanted = count;
          scene.dropAll();
          while (scene.shown < count) await run(1, step);
          await run(30, step);
        };
        await fall();
        await run(20, both);
        const motion = await run(60, step), drawing = await run(60, draw);
        const calm = await run(90, both);
        await fall();
        // Five hits per second, so that much of the field is always in the air or landing.
        let frame = 0;
        const wild = await run(120, (encoder) => {
          if (frame++ % 12 === 0) scene.send({ x: (frame % 7) - 3, z: -3 - (frame % 31), speed: 34, strength: 17, range: 90 });
          both(encoder);
        });
        rows.push({ count, cells: scene.cells, motion, drawing, calm, wild });
      }
      return rows;
    });
    show("Milliseconds per frame, all jellies awake, 2880x1800", rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, round(v)]))));
    /** Where a time reaches the length of a frame. */
    const most = (key) => {
      const above = rows.findIndex((r) => r[key] > 1000 / 60);
      if (above < 1) return undefined;
      const [a, b] = [rows[above - 1], rows[above]];
      return Math.floor(a.count + ((1000 / 60 - a[key]) / (b[key] - a[key])) * (b.count - a.count));
    };
    const at60 = { calm: most("calm"), wild: most("wild") };
    if (!json) console.log("Jellies in 16.7 ms:", at60);
    await page.close();
    return { rows, at60, ...(await live(page.context())) };
  },

  async shots(page) {
    const shoot = (name) => page.screenshot({ path: join(folder, `field-${name}.png`) });
    await page.waitForTimeout(4000);
    await shoot("calm");
    await page.mouse.click(720, 480);
    await page.waitForTimeout(280);
    await shoot("hit");
    await page.waitForTimeout(2500);
    await page.mouse.wheel(0, -900);
    await page.waitForTimeout(1500);
    await page.mouse.click(720, 480);
    await page.waitForTimeout(450);
    await shoot("close");
  },
};

/** The page as the user sees it: how often it draws while it is hit once per second. */
async function live(context) {
  const page = await openPage(context);
  await page.waitForTimeout(3000);
  await page.evaluate(() => {
    const { scene } = window.field, { step } = scene;
    window.times = [];
    scene.step = (encoder) => {
      window.times.push(performance.now());
      step(encoder);
    };
  });
  for (let i = 0; i < 10; i++) {
    await page.mouse.click(300 + 90 * i, 420 + 20 * (i % 4));
    await page.waitForTimeout(1000);
  }
  const { times, count } = await page.evaluate(() => ({ times: window.times, count: window.field.scene.shown }));
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  const result = {
    count, rate: (1000 * gaps.length) / (times.at(-1) - times[0]), p99: gaps[Math.floor(0.99 * gaps.length)], late: gaps.filter((gap) => gap > 25).length, frames: gaps.length,
  };
  if (!json) console.log("The page with its own choice of the number, hit once per second:", result);
  return { live: result };
}

async function openPage(context) {
  const page = await context.newPage();
  const failed = new Promise((_, reject) => page.on("pageerror", reject));
  await page.goto(`http://localhost:${PORT}/field.html`);
  await Promise.race([page.waitForFunction(() => window.field, null, { timeout: 60000 }), failed]);
  return page;
}

if (!(part in PARTS) || (part === "shots" && !folder)) {
  console.error("Usage: node bench/gpu-field.mjs <check|speed|shots folder> [--json]");
  process.exit(1);
}
const configFile = fileURLToPath(new URL("../dev/gpu.vite.ts", import.meta.url));
await build({ configFile, logLevel: "error" });
await takeTurn();
const server = await preview({ configFile, logLevel: "error", preview: { port: PORT, strictPort: true } });
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"] });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const result = await PARTS[part](await openPage(context));
  if (json) console.log(JSON.stringify(result));
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
