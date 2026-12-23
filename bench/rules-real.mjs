// Usage: node bench/rules-real.mjs [rounds] [phone|computer] [mode] [--who average,good] [--new] [--json file]
// Plays rounds with players made of code in the real arena, on four threads. --new plays as somebody who has not made many points yet. Others than
// the usual players: wild swings without looking, and swinger is a good player who does so while nothing falls.
// It takes about a minute for 10 rounds of each player.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { build } from "vite";

const args = process.argv.slice(2), option = (name, fallback) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : fallback);
const json = option("--json", null);
const who = option("--who", "beginner,average,good,greedy").split(","), [count = "10", picture = "phone", mode = "main"] = args.filter((word) => !word.startsWith("--"));
const half = { phone: { x: 4.05, y: 8.77 }, computer: { x: 7.18, y: 4.49 } }[picture];
const root = resolve(import.meta.dirname, ".."), outDir = join(root, ".arena/real");
await build({ root, configFile: false, logLevel: "error", build: { ssr: "bench/rules-real.ts", outDir, emptyOutDir: true, target: "es2023" } });

const jobs = who.flatMap((name) => Array.from({ length: Number(count) }, (_, i) => ({ who: name, half, mode, seed: 1000 + i, longest: 600, isNew: args.includes("--new") }))), done = [], began = Date.now();
let next = 0;
await Promise.all(Array.from({ length: 4 }, async () => {
  const worker = new Worker(join(outDir, "rules-real.js"));
  worker.setMaxListeners(0);
  for (let i = next++; i < jobs.length; i = next++) {
    worker.postMessage(jobs[i]);
    done[i] = await new Promise((resolve, reject) => (worker.once("message", resolve), worker.once("error", reject)));
  }
  await worker.terminate();
}));

const sorted = (list) => [...list].sort((a, b) => a - b), at = (list, share) => sorted(list)[Math.min(list.length - 1, Math.floor(share * list.length))] ?? NaN;
const three = (list, digits = 0) => [0.1, 0.5, 0.9].map((share) => at(list, share).toFixed(digits)).join(" / "), mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
for (const name of who) {
  const reports = done.filter((_, i) => jobs[i].who === name), all = (pick) => reports.flatMap(pick), losses = all(({ losses }) => losses);
  console.log(`\n${name}: ${reports.length} rounds in the real arena on a ${picture}`);
  console.log(`  seconds ${three(all((r) => r.seconds))}   score ${three(all((r) => r.score))}   weightless ${mean(all((r) => r.rushes)).toFixed(1)} a round, first after ${three(all((r) => r.firstRush ?? []))}, then every ${three(all((r) => r.gaps))}`);
  console.log(`  caught ${mean(all((r) => r.caught)).toFixed(1)}   lost to burrs ${((100 * losses.filter(({ to }) => to === "ouch").length) / losses.length).toFixed(0)}%   lines a minute ${((60 * mean(all((r) => r.lines))) / mean(all((r) => r.seconds))).toFixed(1)}   hearts back ${mean(all((r) => r.healed)).toFixed(1)}   sky left clear ${((100 * mean(all((r) => r.words["Clear sky"] ?? 0))) / mean(all((r) => r.rushes))).toFixed(0)}%   points from weightless ${(mean(all((r) => r.sky)) / mean(all((r) => r.rushes))).toFixed(0)} each time, ${((100 * mean(all((r) => r.sky))) / mean(all((r) => r.score))).toFixed(0)}%`);
  console.log(`  nothing whole to cut ${(100 * mean(all((r) => r.empty))).toFixed(0)}% of the time   five or more at once ${(100 * mean(all((r) => r.stormy))).toFixed(1)}%`);
  console.log(`  tossed late by ${Math.max(...all((r) => r.late)).toFixed(3)} s at most   pieces at once ${Math.max(...all((r) => r.mostPieces))}   whole ones ${Math.max(...all((r) => r.mostWhole))}`);
  const names = all((r) => r.steps), share = (name) => Math.round((100 * names.filter((one) => one === name).length) / reports.length);
  console.log(`  steps in % of rounds: ${[...new Set(names)].sort((a, b) => share(b) - share(a)).map((name) => `${name} ${share(name)}`).join(", ")}`);
  console.log(`  after gravity: empty after ${three(all((r) => r.falls), 2)} s, and for ${three(all((r) => r.rests), 2)} s`);
}
// Players of one run after the other end up in one file, for bench/rules-picture.mjs.
if (json) writeFileSync(json, JSON.stringify({ ...(existsSync(json) ? JSON.parse(readFileSync(json, "utf8")) : {}), ...Object.fromEntries(who.map((name) => [name, done.filter((_, i) => jobs[i].who === name)])) }));
console.log(`\n${((Date.now() - began) / 1000).toFixed(0)} s`);
