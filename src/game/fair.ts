/** Is there a way to get all of it, with one hand and without touching a burr? Every wave is asked before it flies. */
import { at, leaves, shows, type Path } from "./field.ts";
import { BURRS, HAND } from "./tuning.ts";

const STEP = 0.04;

/** The longest time in which a jelly shows and no burr is near, or null if there is none that is long enough. */
function opening(path: Path, burrs: readonly Path[], now: number): readonly [number, number] | null {
  let best: readonly [number, number] = [0, 0], since: number | null = null;
  const end = leaves(path);
  for (let t = Math.max(path.enter, now); t <= end + STEP; t += STEP) {
    const free = shows(path, t) && burrs.every((burr) => {
      const a = at(path, t), b = at(burr, t);
      return Math.hypot(a.x - b.x, a.y - b.y) > path.radius + burr.radius + BURRS.room;
    });
    if (free) since ??= t;
    else if (since !== null) {
      if (t - since > best[1] - best[0]) best = [since, t];
      since = null;
    }
  }
  return best[1] - best[0] < Math.min(BURRS.free, end - now) ? null : best;
}

export interface Turn {
  readonly path: Path;
  /** When its stroke may begin. It has to be over HAND.stroke later. */
  readonly time: number;
}

/**
 * An order in which one stroke each gets everything, or null if none was found. `pace` is how fast the world runs. The
 * hand does not get faster with it.
 */
export function schedule(paths: readonly Path[], pace: number, now = -Infinity): readonly Turn[] | null {
  const turns: Turn[] = [];
  const burrs = paths.filter(({ kind }) => kind === "burr");
  const jobs: { path: Path; from: number; to: number }[] = [];
  for (const path of paths) {
    if (path.kind === "burr") continue;
    const window = opening(path, burrs, now);
    if (!window) return null;
    jobs.push({ path, from: Math.max(window[0], path.enter + HAND.see * pace), to: window[1] });
  }
  // One stroke for each, always the one that will be gone first.
  let time = -Infinity;
  while (jobs.length) {
    time = Math.max(time, Math.min(...jobs.map(({ from }) => from)));
    const open = jobs.filter(({ from }) => from <= time).sort((a, b) => a.to - b.to)[0]!;
    turns.push({ path: open.path, time });
    time += HAND.stroke * pace;
    if (time > open.to) return null;
    jobs.splice(jobs.indexOf(open), 1);
  }
  return turns;
}

export const fair = (paths: readonly Path[], pace: number, now?: number): boolean => schedule(paths, pace, now) !== null;
