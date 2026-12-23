// Usage: node scripts/pictures.mjs [--port 5305]
// Lets the game draw the jelly of the loading screen, which goes into index.html, and its own icons, which go into public/.
// Run it again when the look of the jelly has changed, or START in src/ui/lobby.ts.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "./silent.mjs";
import { createServer } from "vite";

const root = resolve(import.meta.dirname, ".."), at = process.argv.indexOf("--port"), port = at < 0 ? 5316 : Number(process.argv[at + 1]);
const server = await createServer({ root, server: { port, strictPort: true }, logLevel: "silent" });
await server.listen();
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--mute-audio"] });

/** The game without its page and without a clock. */
async function open(width, height, ratio = 1) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: ratio });
  page.on("pageerror", (error) => console.log("error:", error.stack));
  await page.goto(`http://localhost:${port}/?driven`);
  await page.waitForFunction(() => window.page, null, { timeout: 60000 });
  await page.evaluate(() => window.page.ready);
  await page.addStyleTag({ content: "#ui, #loading { display: none !important }" });
  await page.evaluate(() => {
    window.run = async (frames, before = () => {}) => {
      for (let i = 0; i < frames; i++) {
        await new Promise((done) => requestAnimationFrame(done));
        before(i);
        window.lobby.step(window.page.frame(1 / 60));
      }
    };
  });
  return page;
}
const shoot = async (page) => (await page.screenshot({ type: "png" })).toString("base64");
/** Drawn twice as large, so that its edges are smooth. */
const halve = (page, data, pixels) => page.evaluate(async ([data, pixels]) => {
  const image = new Image(), canvas = Object.assign(document.createElement("canvas"), { width: pixels, height: pixels });
  image.src = `data:image/png;base64,${data}`;
  await image.decode();
  const c = canvas.getContext("2d");
  c.imageSmoothingQuality = "high";
  c.drawImage(image, 0, 0, pixels, pixels);
  return canvas.toDataURL("image/png").split(",")[1];
}, [data, pixels]);

try {
  // The first jelly as it stands on the title, 100 pixels to a metre, cut out of the dark.
  const METRE = 100, SIZE = 1.35, box = { left: -2.1, top: -1.8, width: 4.2, height: 3.6 };
  const half = 18 * Math.tan((14 * Math.PI) / 180), page = await open(900, Math.round(2 * half * METRE));
  await page.evaluate(() => (window.arena.do({ kind: "clear" }), window.run(3)));
  const empty = await shoot(page);
  await page.evaluate(async (size) => {
    window.lobby.open({ start: { at: { x: 0, y: 0 }, size }, day: { at: { x: 0, y: 0 }, size } }, { isThere: true });
    await window.run(1);
  }, SIZE);
  // As it stands there when it has come to rest.
  await page.evaluate(() => window.run(90));
  const [picture, top, foot] = await page.evaluate(async ([empty, full, box, metre]) => {
    const pixels = async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(box.width * metre, box.height * metre), c = canvas.getContext("2d");
      c.drawImage(image, -(image.width / 2 + box.left * metre), -(image.height / 2 + box.top * metre));
      return [canvas, c, c.getImageData(0, 0, canvas.width, canvas.height)];
    };
    const [, , { data: dark }] = await pixels(empty), [canvas, c, image] = await pixels(full), { data, width, height } = image;
    const light = new Float32Array(width * height);
    for (let i = 0; i < light.length; i++) light[i] = Math.max(...[0, 1, 2].map((k) => data[4 * i + k] - dark[4 * i + k]));
    // Everything that cannot be reached from the rim over dark pixels is jelly.
    const outside = new Uint8Array(light.length), open = [0];
    outside[0] = 1;
    while (open.length) {
      const i = open.pop(), x = i % width;
      for (const j of [x > 0 && i - 1, x < width - 1 && i + 1, i - width, i + width]) if (j !== false && j >= 0 && j < light.length && !outside[j] && light[j] < 60) (outside[j] = 1), open.push(j);
    }
    for (let i = 0; i < light.length; i++) data[4 * i + 3] = outside[i] ? Math.max(0, Math.min(255, 4 * (light[i] - 3))) : 255;
    c.putImageData(image, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.82 }), reader = new FileReader();
    const rows = Array.from({ length: height }, (_, y) => y).filter((y) => outside.subarray(y * width, (y + 1) * width).includes(0));
    return new Promise((done) => ((reader.onload = () => done([reader.result, rows[0], rows.at(-1)])), reader.readAsDataURL(blob)));
  }, [empty, await shoot(page), box, METRE]);
  const file = resolve(root, "index.html"), html = readFileSync(file, "utf8");
  // A little beyond both ends, for the waves.
  const ends = `const EMPTY = ${foot + 10}, FULL = ${top - 16};`;
  writeFileSync(file, html.replace(/--jelly: url\([^)]*\)/, () => `--jelly: url(${picture})`).replace(/const EMPTY = .*;/, ends));
  console.log(`index.html: ${Math.round(picture.length / 1000)} kB`);
  await page.close();

  mkdirSync(resolve(root, "public"), { recursive: true });
  // Cut in two. An icon that others cut to a circle has to keep more dark around it.
  for (const [name, pixels, size] of [["icon-512", 512, 2.35], ["icon-192", 192, 2.35], ["icon-48", 48, 2.35], ["icon-180", 180, 2.1], ["icon-round", 512, 1.75]]) {
    const icon = await open(pixels, pixels, 2);
    await icon.evaluate(async (size) => {
      const { arena } = window;
      await window.run(2);
      window.lobby.open({ start: { at: { x: 0, y: -0.1 }, size }, day: { at: { x: 0, y: 0 }, size } }, { isThere: true });
      await window.run(20);
      const way = (t) => ({ x: 4 * t, y: 0.05 + 1.5 * t });
      await window.run(12, (i) => i < 5 && arena.stroke(i ? (i < 4 ? "move" : "end") : "start", way(i / 2 - 1)));
    }, size);
    writeFileSync(resolve(root, "public", `${name}.png`), Buffer.from(await halve(icon, await shoot(icon), pixels), "base64"));
    await icon.close();
  }
} finally {
  await browser.close();
  await server.close();
}
