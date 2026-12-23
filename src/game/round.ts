/** Plays a round without a page, and writes down what came of it. */
import type { GameEvent, Spot } from "./contract.ts";
import { createFlatArena, type FlatArena } from "./flat.ts";
import type { Player } from "./players.ts";
import type { Keep } from "./records.ts";
import { createRules } from "./rules.ts";
import { NEW } from "./tuning.ts";

export interface Report {
  readonly mode: string;
  readonly seconds: number;
  readonly score: number;
  /** Points made while weightless, and with lines. */
  readonly sky: number;
  readonly rushes: number;
  readonly firstRush: number | null;
  readonly gaps: readonly number[];
  readonly caught: readonly number[];
  /** Cuts in each time without gravity. */
  readonly cuts: readonly number[];
  readonly line: number;
  readonly lines: number;
  /** Hearts that were lost: when, to what, in which wave. */
  readonly losses: readonly { readonly at: number; readonly to: "miss" | "ouch"; readonly wave: string }[];
  readonly healed: number;
  readonly words: Readonly<Record<string, number>>;
  /** Longest time with no whole jelly in the picture outside of weightless, and share of the round spent so. */
  readonly idle: number;
  readonly empty: number;
  /** Share of that time with five or more whole ones in the air. */
  readonly stormy: number;
  readonly mostWhole: number;
  readonly waves: readonly string[];
  /** The small feats that it would have been enough for. */
  readonly steps: readonly string[];
  readonly over: boolean;
}

const FRAME = 1 / 60;

/** The memory of somebody who has played for a while and usually makes so many points. */
export const used = (score: number): Keep => ({ read: () => JSON.stringify({ rounds: 40, best: { score }, last: [score, score, score] }), write() {} });
/** Gets no help, and starts cold. */
export const seasoned = used(NEW.score);

export function playRound(player: Player, seed: number, half: Spot, mode = "main", longest = 900, arena: FlatArena = createFlatArena(half), keep: Keep | undefined = seasoned): Report {
  const rules = createRules(keep);
  rules.start(mode, seed, half);
  let heard: readonly GameEvent[] = [];
  let seconds = 0, sky = 0, floating = false, over = false, healed = 0, lines = 0, quiet = 0, idle = 0, empty = 0, falling = 0, storms = 0, mostWhole = 0, inSky = 0;
  const starts: number[] = [], caught: number[] = [], cuts: number[] = [], losses: Report["losses"][number][] = [], words: Record<string, number> = {};
  while (!over && seconds < longest) {
    const { commands, events } = rules.step(FRAME, heard);
    for (const command of commands) arena.do(command);
    const whole = arena.discs.filter(({ share, y, r }) => share === 1 && y > -half.y - 0.5 * r).length;
    mostWhole = Math.max(mostWhole, arena.discs.filter(({ share }) => share === 1).length);
    for (const event of events) {
      if (event.kind === "score") {
        if (floating) {
          sky += event.gain;
          inSky++;
        }
        if (event.word) words[event.word] = (words[event.word] ?? 0) + 1;
      } else if (event.kind === "combo" && event.count === 2) lines++;
      else if (event.kind === "rush") {
        floating = event.phase !== "end";
        if (event.phase === "end") cuts.push(inSky);
        if (event.phase === "start") {
          inSky = 0;
          starts.push(seconds);
          caught.push(arena.discs.filter(({ share, toss }) => share === 1 && !toss.hazard).length);
        }
      } else if (event.kind === "heart") healed++;
      else if (event.kind === "miss" || (event.kind === "ouch" && !floating)) losses.push({ at: seconds, to: event.kind, wave: rules.waves.at(-1)! });
      else if (event.kind === "round" && event.phase === "over") over = true;
    }
    // A jelly that was seen to be cut is gone, and then one waits.
    if (!floating) {
      falling += FRAME;
      if (whole >= 5) storms += FRAME;
    }
    if (whole || floating) quiet = 0;
    else {
      quiet += FRAME;
      empty += FRAME;
      idle = Math.max(idle, quiet);
    }
    player.play(arena, FRAME);
    heard = arena.step(FRAME);
    seconds += FRAME;
  }
  const { score, rushes, line } = rules.tally;
  return {
    mode, seconds, score, sky, rushes, firstRush: starts[0] ?? null, gaps: starts.slice(1).map((at, i) => at - starts[i]!), caught, cuts, line, lines,
    losses, healed, words, idle, empty: empty / falling, stormy: storms / falling, mostWhole, waves: rules.waves, steps: rules.steps.fresh.map(({ id }) => id), over,
  };
}
