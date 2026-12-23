// Usage: node bench/cut.ts [slice|tear|smash ...] [--rounds 5] [--first]
// Plays cuts, tears and smashes of all moulds with the code in src and with the frozen copy, times every stage of the
// frames in which something is cut, and checks that both make the same pieces that move in the same way.
// With --first it times the first slice after loading instead, in a fresh process each time.
import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import * as geometry from "../src/geometry/index.ts";
import { Seams } from "../src/geometry/seams.ts";
import { createPhysics } from "../src/physics/index.ts";
import { Bench, type Engine, type Frame, MOULDS, SCENES, STAGES } from "./cut-scenes.ts";
import { differences } from "./cut-same.ts";
import { takeTurn } from "./lock.ts";
import * as oldGeometry from "./reference-geometry/geometry/index.ts";
import { createPhysics as createOldPhysics } from "./reference-geometry/physics/index.ts";
import { Seams as OldSeams } from "./reference-geometry/seams.ts";

const ENGINES: Record<string, Engine> = {
  before: { ...oldGeometry, createPhysics: createOldPhysics, createSeams: () => new OldSeams() },
  now: { ...geometry, createPhysics, createSeams: () => new Seams() },
};

const args = process.argv.slice(2);
const option = (name: string) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const rounds = Number(option("--rounds") ?? 5);
const only = option("--only");
const first = args.includes("--first") && args.splice(args.indexOf("--first"), 1).length > 0;
const scenes = Object.keys(SCENES).filter((name) => args.length === 0 || args.includes(name));

const total = (frame: Frame) => STAGES.reduce((sum, stage) => sum + frame[stage], 0);
const mean = (a: readonly number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const median = (a: readonly number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const ms = (x: number) => +x.toFixed(2);

function play(engine: Engine, scene: string, mould: (typeof MOULDS)[number]): Bench {
  const bench = new Bench(engine);
  SCENES[scene](bench, mould);
  return bench;
}

/** The frames in which something was cut. */
const cutting = (bench: Bench) => bench.frames.filter((frame) => frame.cuts > 0);

if (only) {
  const bench = new Bench(ENGINES[only]);
  bench.warmUp();
  SCENES.slice(bench, "pudding");
  console.log(JSON.stringify(cutting(bench)));
} else if (first) {
  await takeTurn();
  console.log(`First slices after loading, Node ${process.versions.node}, ${cpus()[0].model}. Median of ${rounds} processes, milliseconds.`);
  const rows: Record<string, Record<string, number>> = {};
  const runs: Record<string, Frame[][]> = { before: [], now: [] };
  for (let i = 0; i < rounds; i++) {
    for (const engine of i % 2 ? ["now", "before"] : ["before", "now"]) {
      const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--only", engine], { encoding: "utf8" });
      if (child.status !== 0) throw new Error(child.stderr);
      runs[engine].push(JSON.parse(child.stdout));
    }
  }
  for (const engine of ["before", "now"]) {
    for (let slice = 0; slice < 4; slice++) {
      const frames = runs[engine].map((run) => run[slice]);
      const row: Record<string, number> = { cuts: frames[0].cuts };
      for (const stage of STAGES) row[stage] = ms(median(frames.map((f) => f[stage])));
      rows[`${engine}, slice ${slice + 1}`] = { ...row, frame: ms(median(frames.map(total))) };
    }
  }
  console.table(rows);
} else {
  await takeTurn();
  console.log(`Node ${process.versions.node}, ${cpus()[0].model}. ${rounds} runs each after one to warm up, milliseconds.`);
  const rows: Record<string, Record<string, number | string>> = {};
  for (const scene of scenes) {
    const frames: Record<string, Frame[]> = { before: [], now: [] };
    let longest: Record<string, number> = { before: 0, now: 0 };
    const wrong: string[] = [];
    for (const mould of MOULDS) {
      const [a, b] = [play(ENGINES.before, scene, mould), play(ENGINES.now, scene, mould)];
      wrong.push(...differences(a, b).map((text) => `${mould}: ${text}`));
      const worst: Record<string, number[]> = { before: [], now: [] };
      for (let round = 0; round < rounds; round++) {
        for (const engine of round % 2 ? ["now", "before"] : ["before", "now"]) {
          const bench = play(ENGINES[engine], scene, mould);
          frames[engine].push(...cutting(bench));
          worst[engine].push(Math.max(...bench.frames.map(total)));
        }
      }
      for (const engine of ["before", "now"]) longest[engine] = Math.max(longest[engine], median(worst[engine]));
    }
    for (const engine of ["before", "now"]) {
      const cuts = frames[engine].reduce((sum, f) => sum + f.cuts, 0);
      const row: Record<string, number | string> = { cuts: cuts / rounds };
      for (const stage of ["cut", "split", "show", "seams"] as const) row[`${stage}/cut`] = ms(frames[engine].reduce((s, f) => s + f[stage], 0) / cuts);
      row["step/frame"] = ms(mean(frames[engine].map((f) => f.step)));
      row["frame, mean"] = ms(mean(frames[engine].map(total)));
      row["frame, worst"] = ms(longest[engine]);
      rows[`${scene} ${engine}`] = row;
    }
    const [x, y] = ["before", "now"].map((engine) => mean(frames[engine].map(total)));
    rows[`${scene} now`].speedup = +(x / y).toFixed(2);
    rows[`${scene} now`].pieces = wrong.length === 0 ? "identical" : `${wrong.length} differ`;
    for (const text of wrong.slice(0, 5)) console.log(`${scene}, ${text}`);
  }
  console.table(rows);
}
