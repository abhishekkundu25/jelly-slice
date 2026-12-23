/**
 * Players made of code, for tuning. They see late, think about one stroke at a time, have one hand that needs time to
 * get anywhere, and miss by as much as people do. The more is in the air, the worse all of that gets.
 */
import type { Spot } from "./contract.ts";
import type { Disc, FlatArena } from "./flat.ts";
import type { Random } from "./random.ts";
import { GRAVITY } from "./tuning.ts";

export interface Skill {
  /** Seconds from when something shows until it is part of a plan, and how much more for each other thing in the air. */
  readonly reaction: number;
  readonly crowd: number;
  /** Chance that something new is not noticed at first. */
  readonly overlooks: number;
  /** How far off a stroke is, in heights. */
  readonly aim: number;
  /** Heights in a second while cutting. */
  readonly speed: number;
  /** Seconds to lift the hand and bring it to the next stroke. */
  readonly lift: number;
  /** Longer look at a jelly, in case a burr comes behind it. */
  readonly caution: number;
  /** Chance to think of the burrs when planning a stroke, and to stop it when one comes in between. */
  readonly care: number;
  /** Through how many jellies it can lead one stroke. */
  readonly line: number;
  /** Holds back until so many are in the air, but not when one would be gone in less than `nerve` seconds. */
  readonly wants: number;
  readonly nerve: number;
  /** Chance to cut pieces while nothing else is there. */
  readonly pieces: number;
  /** Keeps the star until so many are in the air. */
  readonly holds: number;
}

const GOOD: Skill = { reaction: 0.25, crowd: 0.03, overlooks: 0.03, aim: 0.034, speed: 6, lift: 0.16, caution: 0.05, care: 0.98, line: 4, wants: 3, nerve: 1.25, pieces: 0.85, holds: 3 };

export const SKILLS = {
  /** Sees late, is slow and misses often. */
  child: { reaction: 0.75, crowd: 0.15, overlooks: 0.3, aim: 0.13, speed: 2.4, lift: 0.5, caution: 0, care: 0.5, line: 1, wants: 1, nerve: 0, pieces: 0.5, holds: 0 },
  beginner: { reaction: 0.44, crowd: 0.07, overlooks: 0.16, aim: 0.075, speed: 3.2, lift: 0.32, caution: 0.05, care: 0.75, line: 1, wants: 1, nerve: 0, pieces: 0.3, holds: 0 },
  average: { reaction: 0.31, crowd: 0.045, overlooks: 0.07, aim: 0.052, speed: 4.6, lift: 0.23, caution: 0.06, care: 0.93, line: 2, wants: 1, nerve: 0, pieces: 0.6, holds: 0 },
  good: GOOD,
  /** The hand of a good player in other ways: cuts one jelly after the other and leaves the pieces, or cuts them as well, or waits for lines and leaves them. */
  single: { ...GOOD, line: 1, wants: 1, pieces: 0 },
  mincer: { ...GOOD, line: 1, wants: 1, pieces: 1 },
  liner: { ...GOOD, pieces: 0 },
  /** The hand of a good player, but always wants more. */
  greedy: { reaction: 0.25, crowd: 0.03, overlooks: 0.03, aim: 0.034, speed: 6, lift: 0.16, caution: 0, care: 0.965, line: 6, wants: 4, nerve: 1, pieces: 1, holds: 5 },
  /** Makes no mistakes, but is no faster than a very good human. Shows whether everything can be had. */
  perfect: { reaction: 0.2, crowd: 0, overlooks: 0, aim: 0, speed: 8, lift: 0.1, caution: 0.15, care: 1, line: 2, wants: 1, nerve: 0, pieces: 0, holds: 0 },
} satisfies Record<string, Skill>;

export type SkillId = keyof typeof SKILLS;

export interface Player {
  /** Moves the blade for the next `dt` seconds. */
  play(arena: FlatArena, dt: number): void;
}

/** Through all of these, one after the other, starting then. */
interface Stroke {
  readonly through: readonly Spot[];
  readonly at: number;
}

const far = (a: Spot, b: Spot) => Math.hypot(b.x - a.x, b.y - a.y);
const beyond = (a: Spot, b: Spot, more: number): Spot => {
  const long = far(a, b) || 1;
  return { x: b.x + ((b.x - a.x) * more) / long, y: b.y + ((b.y - a.y) * more) / long };
};
/** The spot after so much of the way. */
function along(through: readonly Spot[], way: number): Spot | null {
  for (let i = 1; i < through.length; i++) {
    const a = through[i - 1]!, b = through[i]!, long = far(a, b);
    if (way <= long) return { x: a.x + ((b.x - a.x) * way) / (long || 1), y: a.y + ((b.y - a.y) * way) / (long || 1) };
    way -= long;
  }
  return null;
}

const normal = (dice: Random) => Math.sqrt(-2 * Math.log(1 - dice.next())) * Math.cos(2 * Math.PI * dice.next());

export function createPlayer(skill: Skill, dice: Random): Player {
  /** When each thing becomes part of a plan. */
  const known = new Map<Disc, number>();
  let now = 0, stroke: Stroke | null = null, down = false, free = 0, hand: Spot = { x: 0, y: 0 };
  let decided = 0;

  /** Where a disc will be. People are good at that. */
  const ahead = (disc: Disc, t: number, arena: FlatArena): Spot => {
    if (arena.weightless) return disc.goal ? { x: disc.goal.x + (disc.x - disc.goal.x) * Math.exp(-5 * t), y: disc.goal.y + (disc.y - disc.goal.y) * Math.exp(-5 * t) } : disc;
    return { x: disc.x + disc.vx * t, y: disc.y + disc.vy * t - (GRAVITY * arena.half.y * t * t) / 2 };
  };
  /** Seconds until it is out of reach at the bottom. */
  const leaves = ({ y, vy }: Disc, arena: FlatArena): number => {
    if (arena.weightless) return Infinity;
    const g = GRAVITY * arena.half.y;
    return (vy + Math.sqrt(Math.max(0, vy * vy + 2 * g * (y + arena.half.y)))) / g;
  };
  const isStar = ({ toss: { mould } }: Disc) => mould === "star";

  function look(arena: FlatArena): Disc[] {
    const there = new Set(arena.discs);
    for (const disc of known.keys()) if (!there.has(disc)) known.delete(disc);
    const load = arena.discs.filter(({ share }) => share === 1).length;
    for (const disc of arena.discs) {
      if (known.has(disc) || disc.y < -arena.half.y - 0.2 * disc.r) continue;
      const missed = dice.chance(skill.overlooks * Math.min(2, load / 2)) ? dice.between(0.4, 1.1) : 0;
      // Pieces come from where one looks already.
      const delay = disc.share < 1 ? 0.5 * skill.reaction : skill.reaction * dice.between(0.8, 1.25) + (disc.toss.hazard ? 0 : skill.caution) + skill.crowd * Math.max(0, load - 1) + missed;
      known.set(disc, now + delay);
    }
    return arena.discs.filter((disc) => (known.get(disc) ?? Infinity) <= now);
  }

  function decide(arena: FlatArena): Stroke | null {
    const seen = look(arena), pace = skill.speed * arena.half.y;
    const burrs = seen.filter(({ toss }) => toss.hazard && dice.chance(skill.care));
    const jellies = seen.filter(({ toss, share }) => !toss.hazard && share === 1);
    let targets = jellies, most = skill.line;
    const star = jellies.find(isStar), others = jellies.filter((disc) => disc !== star);
    const soonest = Math.min(...others.map((disc) => leaves(disc, arena)));
    if (star && skill.holds) {
      // The star waits for a full sky, and the others for the star, as long as nothing gets lost.
      const enough = others.length >= skill.holds || leaves(star, arena) < 0.7 || (soonest < 0.55 && others.length > 1);
      targets = enough ? [star] : others.filter((disc) => leaves(disc, arena) < 0.5);
    } else if (!jellies.length) {
      targets = seen.filter(({ toss, share }) => !toss.hazard && share < 1 && share > 0.1).sort((a, b) => b.share - a.share).slice(0, 6);
      most = 1;
      if (!dice.chance(skill.pieces)) return null;
    } else if (!arena.weightless && jellies.length < skill.wants && soonest > skill.nerve) return null;

    let best: Stroke | null = null, value = 0;
    const consider = (through: Spot[], worth: number) => {
      const travel = far(hand, through[0]!) / (3 * pace);
      const stroke = { through, at: skill.lift + travel };
      worth -= 0.4 * travel;
      if (worth > value && !burrs.some((burr) => meets(stroke, burr, arena))) [best, value] = [{ through, at: now + stroke.at }, worth];
    };
    for (const first of targets) {
      const r = 1.45 * first.r, urgent = (disc: Disc) => 1 + (leaves(disc, arena) < 0.9 ? 1.5 : 0);
      const middle = ahead(first, skill.lift + r / pace, arena);
      if (leaves(first, arena) < skill.lift) continue;
      for (let i = 0; i < 8; i++) {
        const way = (i * Math.PI) / 4, dx = r * Math.cos(way), dy = r * Math.sin(way);
        consider([{ x: middle.x - dx, y: middle.y - dy }, { x: middle.x + dx, y: middle.y + dy }], urgent(first));
      }
      // From one to the next that is near, as far as the skill goes.
      const chain = [middle], left = new Set(targets.filter((disc) => disc !== first));
      let time = skill.lift + r / pace, worth = urgent(first), last = first;
      while (chain.length < most && left.size) {
        const here = chain.at(-1)!;
        const [next, spot] = [...left].map((disc) => [disc, ahead(disc, time + far(here, disc) / pace, arena)] as const).reduce((a, b) => (far(here, b[1]) < far(here, a[1]) ? b : a));
        left.delete(next);
        time += far(here, spot) / pace;
        chain.push(spot);
        worth += 1.6 * urgent(next);
        last = next;
        consider([beyond(chain[1]!, chain[0]!, r), ...chain, beyond(chain.at(-2)!, chain.at(-1)!, 1.45 * last.r)], worth);
      }
    }
    return best;
  }

  /** Whether a stroke that starts `at` seconds from now would come too close to a burr. */
  function meets({ through, at }: Stroke, burr: Disc, arena: FlatArena): boolean {
    const pace = skill.speed * arena.half.y, step = 0.6 * burr.r;
    for (let way = 0; ; way += step) {
      const spot = along(through, way);
      if (!spot) return false;
      if (far(spot, ahead(burr, at + way / pace, arena)) < 1.4 * burr.r) return true;
    }
  }

  return {
    play(arena, dt) {
      now += dt;
      const { y: h } = arena.half;
      if (!stroke && now >= free && now >= decided) {
        decided = now + 0.04;
        const plan = decide(arena);
        if (plan) {
          const load = arena.discs.filter(({ share }) => share === 1).length;
          const off = skill.aim * h * (1 + 0.1 * Math.max(0, load - 2)) * (arena.weightless ? 0.6 : 1);
          stroke = { through: plan.through.map(({ x, y }) => ({ x: x + off * normal(dice), y: y + off * normal(dice) })), at: plan.at + 0.25 * skill.aim * normal(dice) };
        }
      } else look(arena);
      if (!stroke || now < stroke.at) return;
      const { through, at } = stroke;
      if (!down) {
        // One more look before the blade goes down.
        const plan = { through, at: 0 };
        if (arena.discs.some((disc) => disc.toss.hazard && (known.get(disc) ?? Infinity) <= now && meets(plan, disc, arena)) && dice.chance(skill.care)) {
          [stroke, free] = [null, now];
          return;
        }
        arena.stroke("start", through[0]!);
        down = true;
      }
      const spot = along(through, (now - at) * skill.speed * h);
      hand = spot ?? through.at(-1)!;
      if (spot) arena.stroke("move", hand);
      else {
        arena.stroke("end", hand);
        [stroke, down, free] = [null, false, now];
      }
    },
  };
}

/** Moves the blade up and down across the picture without looking. The rules must not reward that. */
export function createScribbler(): Player {
  let t = 0;
  return {
    play(arena, dt) {
      const spot = () => ({ x: arena.half.x * 0.8 * Math.sin(t * 2.3), y: arena.half.y * 0.5 * Math.sin(t * 17) });
      if (t === 0) arena.stroke("start", spot());
      t += dt;
      arena.stroke("move", spot());
    },
  };
}

/** Swings as fast as it can, up and down and to and fro, and looks at nothing. */
export function createWild(dice: Random): Player {
  const LONG = 0.13, LIFT = 0.05;
  let t = 0, from: Spot = { x: 0, y: 0 }, to: Spot = { x: 0, y: 0 }, down = false;
  return {
    play(arena, dt) {
      const { x: w, y: h } = arena.half, wide = Math.min(w, 1.2 * h);
      t += dt;
      if (!down) {
        if (t < LIFT) return;
        const angle = dice.between(0, 2 * Math.PI), long = 0.7 * wide, x = dice.between(-0.5, 0.5) * wide, y = dice.between(-0.4, 0.5) * h;
        [from, to] = [-1, 1].map((side) => ({ x: x + side * long * Math.cos(angle), y: y + side * long * Math.sin(angle) })) as [Spot, Spot];
        arena.stroke("start", from);
        [t, down] = [0, true];
        return;
      }
      const part = Math.min(1, t / LONG), spot = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part };
      arena.stroke(part < 1 ? "move" : "end", spot);
      if (part === 1) [t, down] = [0, false];
    },
  };
}

/** Plays with care, but swings as soon as nothing falls. Shows what looking is worth there. */
export function createSwinger(skill: Skill, dice: Random): Player {
  const careful = createPlayer(skill, dice), wild = createWild(dice);
  return { play: (arena, dt) => (arena.weightless ? wild : careful).play(arena, dt) };
}

export type Who = SkillId | "scribbler" | "wild" | "swinger";
export const playerOf = (who: Who, dice: Random): Player =>
  who === "scribbler" ? createScribbler() : who === "wild" ? createWild(dice) : who === "swinger" ? createSwinger(SKILLS.good, dice) : createPlayer(SKILLS[who], dice);

/** About what they make in a round, which decides how a round starts for them. */
export const USUAL: Readonly<Record<Who, number>> = {
  child: 300, beginner: 1400, average: 6000, good: 25000, single: 25000, mincer: 25000, liner: 25000, greedy: 15000, perfect: 25000, scribbler: 700, wild: 1000, swinger: 12000,
};
