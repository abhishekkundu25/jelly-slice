/**
 * An arena made of circles, for tests, for players made of code and for play-flat.html. It keeps the contract, and has
 * no engine: a jelly is a disc that a stroke cuts along the chord from where the blade goes in to where it comes out.
 */
import type { Arena, Command, GameEvent, JellyId, Spot, Toss } from "./contract.ts";
import { GRAVITY, SIZE } from "./tuning.ts";

export interface Disc {
  readonly toss: Toss;
  x: number;
  y: number;
  vx: number;
  vy: number;
  readonly r: number;
  /** Part of the whole jelly. */
  readonly share: number;
  /** Where it goes to and hangs, when it was tossed without gravity. */
  goal: Spot | null;
  /** The blade is in it, since here, as seen from its middle. */
  inside: Spot | null;
}

export interface FlatArena extends Arena {
  half: Spot;
  readonly discs: readonly Disc[];
  /** What was ordered and has not entered yet. */
  readonly waiting: number;
  readonly weightless: boolean;
}

/** What the real arena can do as well, so that nobody gets used to more. */
const MOST_PIECES = 20, CUTS_PER_SECOND = 8, CUTS_AT_ONCE = 8;
/** Smaller pieces are not cut any more. */
const CRUMB = 0.05;
/** A chord shorter than this part of the radius is a graze. */
const GRAZE = 0.7;
/** Burrs are smaller to the blade than to the eye. */
const BURR = 0.72;
/** So many metres beside a jelly the blade still cuts it. */
const NEAR = 0.16;
/** Radius of the pocket with the liquid, as a part of that of the jelly. */
const POCKET = 0.55;

/** Where the way from a to b crosses a circle around 0: shares of the way, or null. */
function crossing(a: Spot, b: Spot, r: number): readonly [number, number] | null {
  const dx = b.x - a.x, dy = b.y - a.y, long = dx * dx + dy * dy;
  if (long === 0) return null;
  const middle = -(a.x * dx + a.y * dy) / long, off = (a.x * dy - a.y * dx) ** 2 / long;
  if (off >= r * r) return null;
  const reach = Math.sqrt((r * r - off) / long);
  return [middle - reach, middle + reach];
}

export function createFlatArena(half: Spot): FlatArena {
  let discs: Disc[] = [], queue: { toss: Toss; at: number }[] = [];
  let time = 0, pace = 1, goal = 1, change = 0, gravity = true, budget = CUTS_AT_ONCE;
  let stroke = 0, blade: Spot | null = null;
  let moves: { phase: "start" | "move" | "end"; at: Spot }[] = [];
  const cuts = new Map<JellyId, number>();
  let events: GameEvent[] = [];

  function enter(toss: Toss): void {
    const g = GRAVITY * half.y, vy = Math.sqrt(2 * g * Math.max(0.01, toss.peak.y - toss.from.y));
    const r = toss.size * SIZE.mould[toss.mould];
    discs.push({ toss, x: toss.from.x, y: toss.from.y, vx: ((toss.peak.x - toss.from.x) * g) / vy, vy, r, share: 1, goal: gravity ? null : toss.peak, inside: null });
    events.push({ kind: "tossed", time, id: toss.id, at: toss.from, size: toss.size, hazard: toss.hazard });
  }

  function cut(disc: Disc, a: Spot, b: Spot, speed: number): void {
    const dx = b.x - a.x, dy = b.y - a.y, long = Math.hypot(dx, dy);
    const { toss } = disc;
    if (!toss.hazard && (long < GRAZE * disc.r || disc.share < CRUMB || budget < 1)) return;
    budget--;
    const off = (a.x * dy - a.y * dx) / (long || 1), q = Math.min(1, Math.abs(off) / disc.r);
    const small = (Math.acos(q) - q * Math.sqrt(1 - q * q)) / Math.PI;
    const parts = [disc.share * small, disc.share * (1 - small)] as const;
    const depth = (cuts.get(toss.id) ?? 0) + 1;
    cuts.set(toss.id, depth);
    const spills = toss.liquid !== null && depth === 1 && q < POCKET;
    events.push({
      kind: "cut", time, id: toss.id, stroke, at: { x: disc.x, y: disc.y }, speed, whole: disc.share, parts, depth,
      liquid: depth === 1 ? toss.liquid : null, flavour: toss.flavour, hazard: toss.hazard, spills, nick: { x: disc.x, y: disc.y },
    });
    discs.splice(discs.indexOf(disc), 1);
    if (toss.hazard) return;
    if (toss.liquid && spills) events.push({ kind: "gush", time, at: { x: disc.x, y: disc.y }, liquid: toss.liquid, strength: Math.min(1, 2 * small) });
    // To the side of the blade that the smaller part is on.
    const side = Math.sign(off) || 1, nx = (side * dy) / (long || 1), ny = (-side * dx) / (long || 1);
    parts.forEach((share, i) => {
      const way = i ? -1 : 1, r = disc.r * Math.sqrt(share / disc.share), push = way * 0.35 * half.y * (gravity ? 1 : 0.8);
      const away = way * (disc.r - r * 0.6) * (i ? 0.5 : 1);
      discs.push({ ...disc, x: disc.x + nx * away, y: disc.y + ny * away, vx: disc.vx + nx * push, vy: disc.vy + ny * push, r, share, goal: null, inside: null });
    });
    const pieces = discs.filter(({ share }) => share < 1);
    for (const old of pieces.sort((p, q) => p.share - q.share).slice(0, Math.max(0, pieces.length - MOST_PIECES))) discs.splice(discs.indexOf(old), 1);
  }

  function slice(from: Spot, to: Spot, dt: number): void {
    const speed = Math.hypot(to.x - from.x, to.y - from.y) / Math.max(dt, 1e-3);
    for (const disc of [...discs]) {
      const a = { x: from.x - disc.x, y: from.y - disc.y }, b = { x: to.x - disc.x, y: to.y - disc.y };
      const { hazard } = disc.toss;
      const hit = crossing(a, b, hazard ? BURR * disc.r : disc.r + NEAR), meets = hit && hit[0] <= 1 && hit[1] >= 0;
      if (hazard) {
        if (meets) cut(disc, a, b, speed);
        continue;
      }
      const spot = (s: number): Spot => ({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s });
      // The jelly moves too, so between two frames it can have come over the blade, or have left it.
      if (meets && !disc.inside) {
        disc.inside = spot(Math.max(0, hit[0]));
        if (hit[1] > 1) events.push({ kind: "touch", time, id: disc.toss.id, at: { x: to.x, y: to.y }, speed });
      }
      if (disc.inside && (!meets || hit[1] <= 1)) {
        const since = disc.inside;
        disc.inside = null;
        cut(disc, since, meets ? spot(hit[1]) : a, speed);
      }
    }
  }

  function strokes(dt: number): void {
    const many = moves.filter(({ phase }) => phase !== "start").length;
    for (const { phase, at } of moves) {
      if (phase === "start") {
        stroke++;
        for (const disc of discs) disc.inside = null;
        events.push({ kind: "stroke", time, stroke, phase, at });
      } else if (blade) {
        slice(blade, at, dt / many);
        events.push({ kind: "blade", time, at, speed: Math.hypot(at.x - blade.x, at.y - blade.y) / Math.max(dt / many, 1e-3) });
      }
      blade = at;
      if (phase === "end") {
        // Lifted inside: most of the way through is as good as through.
        for (const disc of [...discs]) {
          const since = disc.inside, last = { x: at.x - disc.x, y: at.y - disc.y };
          if (since && Math.hypot(last.x - since.x, last.y - since.y) > disc.r) cut(disc, since, last, 0);
        }
        events.push({ kind: "stroke", time, stroke, phase, at });
        blade = null;
      }
    }
    moves = [];
  }

  function fly(dt: number): void {
    const calm = Math.exp(-3.5 * dt);
    for (const disc of discs) {
      if (gravity) disc.vy -= GRAVITY * half.y * dt;
      else if (disc.goal) {
        disc.vx = (disc.goal.x - disc.x) * 5;
        disc.vy = (disc.goal.y - disc.y) * 5;
      } else {
        disc.vx *= calm;
        disc.vy *= calm;
      }
      disc.x += disc.vx * dt;
      disc.y += disc.vy * dt;
      if (!gravity && !disc.goal) {
        const low = 0.9 * half.y - disc.r, wide = 0.95 * half.x - disc.r;
        disc.x = Math.max(-wide, Math.min(wide, disc.x));
        disc.y += (Math.max(-low, Math.min(low, disc.y)) - disc.y) * Math.min(1, 5 * dt);
      }
    }
    if (!gravity) return;
    for (const disc of [...discs]) {
      if ((disc.y > -half.y - 1.25 * disc.r || disc.vy > 0) && Math.abs(disc.x) < half.x + 2 * disc.r) continue;
      discs.splice(discs.indexOf(disc), 1);
      events.push({ kind: "lost", time, id: disc.toss.id, wasCut: disc.share < 1, hazard: disc.toss.hazard });
    }
  }

  return {
    half,
    get time() {
      return time;
    },
    get discs() {
      return discs;
    },
    get waiting() {
      return queue.length;
    },
    get weightless() {
      return !gravity;
    },
    do(command: Command) {
      if (command.kind === "toss") queue.push({ toss: command.toss, at: time + command.toss.delay });
      else if (command.kind === "time") {
        goal = command.pace;
        change = Math.abs(goal - pace) / Math.max(command.over, 1e-6);
        if (command.over === 0) pace = goal;
      } else if (command.kind === "gravity") {
        gravity = command.on;
        if (gravity) for (const disc of discs) disc.goal = null;
      } else {
        [discs, queue] = [[], []];
        cuts.clear();
      }
    },
    stroke(phase, at) {
      moves.push({ phase, at });
    },
    step(real) {
      half = this.half;
      events = [];
      const before = pace;
      pace = pace < goal ? Math.min(goal, pace + change * real) : Math.max(goal, pace - change * real);
      const dt = (real * (before + pace)) / 2;
      time += dt;
      budget = Math.min(CUTS_AT_ONCE, budget + CUTS_PER_SECOND * real);
      for (const { toss } of queue.filter(({ at }) => at <= time)) enter(toss);
      queue = queue.filter(({ at }) => at > time);
      fly(dt);
      strokes(real);
      return events;
    },
  };
}
