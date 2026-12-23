// Usage: node bench/research/arithmetic/gpu/run.mjs <plans|check|speed> [mould ...] [--rounds 3] [--only "variant;variant"]
// Rows of cells that hand on their faces, against the GPU solver as it was, in a headless Chrome.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { takeTurn } from "../../../lock.ts";

const PORT = 5187;
const args = process.argv.slice(2);
const at = args.indexOf("--rounds");
const rounds = at < 0 ? 3 : Number(args.splice(at, 2)[1]);
const only = args.indexOf("--only");
const wanted = only < 0 ? null : args.splice(only, 2)[1].split(";");
const [part, ...named] = args;
const moulds = named.length ? named : ["pudding"];

const VARIANTS = {
  "as it was": {},
  "rows, nothing kept": { rows: true },
  "rows keep places": { rows: true, keepsPlaces: true },
  "rows keep shifts": { rows: true, keepsShifts: true },
  "rows keep both": { rows: true, keepsPlaces: true, keepsShifts: true },
  "rows keep both in vain": { rows: true, keepsPlaces: true, keepsShifts: true, keepsInVain: true },
  "lean law": { lean: true },
  "looks first": { looksFirst: true },
  "mixes bends": { mixesBends: true },
  "mixes bends, lean law": { mixesBends: true, lean: true },
  "blends places": { blendsPlaces: true },
  "narrow": { mixesBends: true, blendsPlaces: true },
  "all of it": { rows: true, keepsPlaces: true, keepsShifts: true, lean: true, looksFirst: true },
};

if (wanted) for (const name of Object.keys(VARIANTS)) if (name !== "as it was" && !wanted.includes(name)) delete VARIANTS[name];

const configFile = fileURLToPath(new URL("./vite.ts", import.meta.url));
await build({ configFile, logLevel: "error" });
await takeTurn();
const server = await preview({ configFile, logLevel: "error", preview: { port: PORT, strictPort: true } });
const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu", "--ignore-gpu-blocklist", "--use-angle=metal"] });
try {
  const page = await browser.newPage();
  page.on("console", (message) => message.type() === "error" && console.error(message.text()));
  const failed = new Promise((_, reject) => page.on("pageerror", reject));
  await page.goto(`http://localhost:${PORT}/bench/research/arithmetic/gpu/page.html`);
  await Promise.race([page.waitForFunction(() => window.rows), failed]);
  const call = (name, ...rest) => Promise.race([page.evaluate(([name, rest]) => window.rows[name](...rest), [name, rest]), failed]);
  if (part === "plans") {
    for (const mould of moulds) for (const rows of [false, true]) console.log(mould, rows ? "rows" : "cells", JSON.stringify(await call("plan", mould, { rows })));
  } else if (part === "check") {
    for (const [name, variant] of Object.entries(VARIANTS).slice(1)) {
      // After a few frames a wrong step would show as more than rounding. After three seconds even rounding has grown.
      for (const mould of moulds) for (const frames of [1, 12, 180]) console.log(name, JSON.stringify(await call("compare", mould, variant, 64, frames)));
    }
    for (const name of Object.keys(VARIANTS)) for (const scene of ["land", "wobble", "rest"]) console.log(name, scene, (await call("scene", scene, VARIANTS[name])).toExponential(1));
  } else {
    const times = {};
    for (const mould of moulds) {
      // Every round takes the variants in another order, so that a drift of the clock hits all of them.
      for (let round = 0; round < rounds; round++) {
        const names = Object.keys(VARIANTS);
        for (const name of names.map((_, i) => names[(i + 3 * round) % names.length])) {
          const { ms, rate } = await call("speed", mould, 1536, VARIANTS[name]);
          (times[`${mould}, ${name}`] ??= []).push({ ms, rate });
        }
      }
    }
    console.log(`Chrome ${browser.version()}, 1536 awake jellies, GPU time, median of ${rounds} rounds`);
    const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];
    console.table(Object.fromEntries(Object.entries(times).map(([name, runs]) => {
      const base = median(times[`${name.split(",")[0]}, as it was`].map((r) => r.ms));
      const ms = median(runs.map((r) => r.ms));
      return [name, { "ms per frame": +ms.toFixed(2), "least and most": runs.map((r) => r.ms.toFixed(2)).sort().filter((_, i, all) => i === 0 || i === all.length - 1).join(" "), "M cell-substeps/s": Math.round(median(runs.map((r) => r.rate))), "x as it was": +(base / ms).toFixed(3) }];
    })));
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
