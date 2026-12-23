/**
 * Plays rounds with players made of code: `node bench/rules.ts [rounds] [phone|computer] [mode]`. Prints what a designer
 * wants to know, and with `--json file` writes every round.
 */
import { writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { playerOf, USUAL, type Who } from "../src/game/players.ts";
import { random } from "../src/game/random.ts";
import { playRound, used, type Report } from "../src/game/round.ts";

/** As the real arena has them, see bench/rules-real.mjs. */
const HALVES = { phone: { x: 4.05, y: 8.77 }, computer: { x: 7.18, y: 4.49 } };
export type Picture = keyof typeof HALVES;
const WHO: readonly Who[] = ["scribbler", "wild", "swinger", "beginner", "average", "good", "greedy"];

function rounds(who: Who, picture: Picture, mode: string, seeds: readonly number[], longest: number): Report[] {
  return seeds.map((seed) => playRound(playerOf(who, random(seed, 7)), seed, HALVES[picture], mode, longest, undefined, used(USUAL[who])));
}

export const at = (sorted: readonly number[], share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? NaN;
const sorted = (list: readonly number[]) => [...list].sort((a, b) => a - b);
const three = (list: readonly number[], digits = 0) => [0.1, 0.5, 0.9].map((share) => at(sorted(list), share).toFixed(digits)).join(" / ");
const mean = (list: readonly number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);

function print(who: string, reports: readonly Report[]): void {
  const losses = reports.flatMap(({ losses }) => losses), seconds = reports.map(({ seconds }) => seconds);
  const minutes = mean(seconds) / 60, count: Record<string, number> = {};
  for (const { wave } of losses) count[wave] = (count[wave] ?? 0) + 1;
  const flown: Record<string, number> = {};
  for (const wave of reports.flatMap(({ waves }) => waves)) flown[wave] = (flown[wave] ?? 0) + 1;
  const risky = Object.entries(count).map(([wave, n]) => [wave, (100 * n) / flown[wave]!] as const).sort((a, b) => b[1] - a[1]);
  const words: Record<string, number> = {};
  for (const report of reports) for (const [word, n] of Object.entries(report.words)) words[word] = (words[word] ?? 0) + n / reports.length;
  console.log(`\n${who}: ${reports.length} rounds, ${reports.filter(({ over }) => !over).length} without an end`);
  console.log(`  seconds ${three(seconds)}   score ${three(reports.map(({ score }) => score))}   points a minute ${(mean(reports.map(({ score }) => score)) / minutes).toFixed(0)}`);
  console.log(`  weightless ${mean(reports.map(({ rushes }) => rushes)).toFixed(1)} a round, first after ${three(reports.flatMap(({ firstRush }) => firstRush ?? []))}, then every ${three(reports.flatMap(({ gaps }) => gaps))}, none in ${((100 * reports.filter(({ rushes }) => !rushes).length) / reports.length).toFixed(0)}% of rounds`);
  console.log(`  caught ${mean(reports.flatMap(({ caught }) => caught)).toFixed(1)}   cuts in it ${three(reports.flatMap(({ cuts }) => cuts))}   points from it ${(mean(reports.map(({ sky }) => sky)) / mean(reports.map(({ rushes }) => rushes))).toFixed(0)} each time, ${((100 * mean(reports.map(({ sky }) => sky))) / mean(reports.map(({ score }) => score))).toFixed(0)}%   hearts back ${mean(reports.map(({ healed }) => healed)).toFixed(2)}`);
  console.log(`  lost to burrs ${((100 * losses.filter(({ to }) => to === "ouch").length) / losses.length).toFixed(0)}%   lines a minute ${(mean(reports.map(({ lines }) => lines)) / minutes).toFixed(1)}   longest line ${three(reports.map(({ line }) => line))}`);
  console.log(`  nothing whole in the picture ${(100 * mean(reports.map(({ empty }) => empty))).toFixed(0)}% of the time, longest ${three(reports.map(({ idle }) => idle), 1)}   most at once ${Math.max(...reports.map(({ mostWhole }) => mostWhole))}`);
  console.log(`  hearts per 100 waves: ${risky.map(([wave, n]) => `${wave} ${n.toFixed(0)}`).join(", ")}`);
  console.log(`  words a round: ${Object.entries(words).map(([word, n]) => `${word} ${n.toFixed(1)}`).join(", ")}`);
}

interface Job {
  readonly who: Who;
  readonly picture: Picture;
  readonly mode: string;
  readonly seeds: readonly number[];
  readonly longest: number;
}

/** On a few threads, because others work on the same machine. */
export async function many(jobs: readonly Job[]): Promise<Report[][]> {
  const threads = Math.min(4, availableParallelism()), done: Report[][] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: threads }, async () => {
      const worker = new Worker(new URL(import.meta.url));
      worker.setMaxListeners(0);
      for (let i = next++; i < jobs.length; i = next++) {
        worker.postMessage(jobs[i]);
        done[i] = await new Promise((resolve, reject) => {
          worker.once("message", resolve);
          worker.once("error", reject);
        });
      }
      await worker.terminate();
    }),
  );
  return done;
}

if (!isMainThread) parentPort!.on("message", ({ who, picture, mode, seeds, longest }: Job) => parentPort!.postMessage(rounds(who, picture, mode, seeds, longest)));
else if (process.argv[1] === import.meta.filename) {
  const [count = "200", picture = "phone", mode = "main"] = process.argv.slice(2).filter((word) => !word.startsWith("--"));
  const perfect = process.argv.includes("--perfect"), who: readonly Who[] = perfect ? ["perfect"] : WHO;
  const PART = 10, seeds = Array.from({ length: Math.ceil(Number(count) / PART) }, (_, i) => Array.from({ length: PART }, (_, k) => 1000 + i * PART + k));
  const jobs = who.flatMap((who) => seeds.map((seeds): Job => ({ who, picture: picture as Picture, mode, seeds, longest: perfect ? 400 : 900 })));
  const began = Date.now(), results = await many(jobs);
  const all = Object.fromEntries(who.map((name) => [name, results.filter((_, i) => jobs[i]!.who === name).flat()]));
  for (const [name, reports] of Object.entries(all)) print(name, reports);
  console.log(`\n${((Date.now() - began) / 1000).toFixed(0)} s`);
  const json = process.argv.indexOf("--json");
  if (json > 0) writeFileSync(process.argv[json + 1]!, JSON.stringify(all));
}
