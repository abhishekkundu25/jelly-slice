// Usage: node native/tools/browsers.ts [chromium firefox webkit]
// Uses the installed Chrome, and Playwright's Firefox and WebKit or those at the paths in $FIREFOX and $WEBKIT.
// Plays every scene in real browser engines, and compares the bits of the state with those of the reference there.
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { build, preview } from "vite";
import { takeTurn } from "../../bench/lock.ts";
import { SCENARIOS } from "../../bench/scenarios.ts";
import type { Run } from "./browsers/page.ts";

const ROUNDS = 5;
const PORT = 5191;
const engines = {
  chromium: () => chromium.launch({ channel: "chrome" }),
  firefox: () => firefox.launch({ executablePath: process.env.FIREFOX }),
  webkit: () => webkit.launch({ executablePath: process.env.WEBKIT }),
};
const asked = process.argv.slice(2);
const root = fileURLToPath(new URL("browsers", import.meta.url));
const outDir = fileURLToPath(new URL("../../.builds/exact-cpu-browsers", import.meta.url));

await build({ root, configFile: false, logLevel: "warn", build: { target: "es2023", outDir, emptyOutDir: true } });
const server = await preview({ root, configFile: false, build: { outDir }, preview: { port: PORT, strictPort: true } });
await takeTurn();
for (const [name, launch] of Object.entries(engines)) {
  if (asked.length > 0 && !asked.includes(name)) continue;
  const browser = await launch();
  const page = await browser.newPage();
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => "run" in window);
  const rows: Record<string, Record<string, string | number>> = {};
  for (const scenario of SCENARIOS) {
    const r = await page.evaluate(([scene, rounds]) => (window as unknown as { run: Run }).run(scene, rounds), [scenario.name, ROUNDS] as const);
    rows[scenario.name] = {
      "ref ms": +r.reference.toFixed(3), ms: +r.now.toFixed(3), x: +(r.reference / r.now).toFixed(2),
      state: r.different ? `differs in ${r.different} of ${r.frames} frames` : "exact",
    };
  }
  console.log(name, browser.version());
  console.table(rows);
  await browser.close();
}
await server.close();
