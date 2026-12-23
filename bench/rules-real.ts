/**
 * The players made of code in the real arena, with real jelly and the real blade, but hardly any loose liquid, which has
 * no part in the rules. `node bench/rules-real.mjs` builds and runs this.
 */
import { parentPort } from "node:worker_threads";
import { asFlat } from "../src/arena/discs.ts";
import { JellyArena } from "../src/arena/index.ts";
import type { Spot } from "../src/game/contract.ts";
import { playerOf, USUAL, type Who } from "../src/game/players.ts";
import { random } from "../src/game/random.ts";
import { playRound, used, type Report } from "../src/game/round.ts";

export interface Job {
  readonly who: Who;
  readonly half: Spot;
  readonly mode: string;
  readonly seed: number;
  readonly longest: number;
  /** Somebody who has not played an ordinary round yet. */
  readonly isNew: boolean;
}

export interface RealReport extends Report {
  /** How long after their time jellies were tossed at most, and how many pieces there were at most and in the finale. */
  readonly late: number;
  readonly mostPieces: number;
  /** Real seconds from the end of weightless until the picture was empty, and for how long it stayed so. */
  readonly falls: readonly number[];
  readonly rests: readonly number[];
}

const FRAME = 1 / 60;

function play({ who, half, mode, seed, longest, isNew }: Job): RealReport {
  const real = new JellyArena({ addBody() {}, updateBody() {}, removeBody() {}, setLiquids() {} });
  real.resize(half);
  real.cutTime = Infinity;
  real.liquids.loose.refine({ ...real.liquids.loose.level, most: 60 });
  const arena = asFlat(real), { step, do: act } = arena, due = new Map<number, number>(), falls: number[] = [], rests: number[] = [];
  let late = 0, mostPieces = 0, seconds = 0, since: number | null = null, emptied: number | null = null;
  arena.do = (command) => {
    if (command.kind === "toss") due.set(command.toss.id, real.time + command.toss.delay);
    if (command.kind === "gravity" && command.on && real.weightless) (since = seconds), (emptied = null);
    act(command);
  };
  arena.step = (dt) => {
    const events = step(dt);
    seconds += dt;
    for (const event of events) if (event.kind === "tossed") late = Math.max(late, event.time - (due.get(event.id) ?? event.time));
    mostPieces = Math.max(mostPieces, arena.discs.filter(({ share }) => share < 1).length);
    if (since !== null) {
      const seen = [...real.pieces.values()].some(({ state: { middle: [, y], reach } }) => y + 0.8 * reach > -half.y);
      if (!seen && emptied === null) falls.push((emptied = seconds) - since);
      if (seen && emptied !== null) rests.push(seconds - emptied), (since = null);
    }
    return events;
  };
  return { ...playRound(playerOf(who, random(seed, 7)), seed, half, mode, longest, arena, isNew ? { read: () => null, write() {} } : used(USUAL[who])), late, mostPieces, falls, rests };
}

parentPort!.on("message", (job: Job) => parentPort!.postMessage(play(job)));
