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

/** `pace` is how fast the world runs. The hand does not get faster with it. */
export function fair(paths: readonly Path[], pace: number, now = -Infinity): boolean {
  const burrs = paths.filter(({ kind }) => kind === "burr");
  const jobs: { from: number; to: number }[] = [];
  for (const path of paths) {
    if (path.kind === "burr") continue;
    const window = opening(path, burrs, now);
    if (!window) return false;
    jobs.push({ from: Math.max(window[0], path.enter + HAND.see * pace), to: window[1] });
  }
  // One stroke for each, always the one that will be gone first.
  let time = -Infinity;
  while (jobs.length) {
    time = Math.max(time, Math.min(...jobs.map(({ from }) => from)));
    const open = jobs.filter(({ from }) => from <= time).sort((a, b) => a.to - b.to)[0]!;
    time += HAND.stroke * pace;
    if (time > open.to) return false;
    jobs.splice(jobs.indexOf(open), 1);
  }
  return true;
}
