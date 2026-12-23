import { add } from "./dom";
import { BOTTOM, LINE, setLine, TOP } from "./letters";
import { isCalm, jellyAt, play } from "./motion";
import { zoomOf } from "./places";

/** Pixels in the page. */
export interface Point {
  readonly x: number;
  readonly y: number;
}
/** Where something was cut. */
export interface Site {
  readonly at: Point;
  readonly clear: number;
  /** One long. */
  readonly way: Point;
  readonly top: number;
  /** How far the liquid that was in it will have gone while one reads. */
  readonly flow: Point;
}
/** Something round that nothing may cover, in pixels. */
export interface Danger extends Point {
  readonly reach: number;
}
export type Tone = "word" | "combo" | "gain";

export interface Line {
  readonly text: string;
  /** Pixels for a unit of the letters, of which a small letter has 70. */
  readonly size: number;
  readonly tone: Tone;
}

const COLOURS: Record<Tone, readonly [top: string, bottom: string]> = {
  word: ["#ffe3ec", "#ff7ea0"],
  combo: ["#ffffff", "#ffc48a"],
  gain: ["#ffffff", "#e9e2ff"],
};
/** Between two lines, and from the rim of the picture. */
const GAP = 3, RIM = 10;
/** Milliseconds for which something that pops up keeps its place for itself. */
const FRESH = 500;
/** Room between two of them, so that one can still get a second line. */
const APART = 14;
/** Nothing that pops up comes nearer to a hazard than so many times how large that is. */
const FEAR = 1.5;
/** Milliseconds that a word has for itself before another one may take its place, and in which it goes. */
const READS = 450, LEAVES = 110;
const paths = new Map<string, Path2D>();

function pathOf(path: string): Path2D {
  let known = paths.get(path);
  if (!known) paths.set(path, (known = new Path2D(path)));
  return known;
}

/** How much larger everything is than on a phone. */
const zoom = (): number => zoomOf(innerWidth, innerHeight);

/** One thing that pops up. Its text is drawn once, and then only its layer moves. */
class Pop {
  readonly root: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  /** What it stands beside. */
  site: Site | null = null;
  /** Where it is, and the size of what is seen of it. */
  x = 0;
  y = 0;
  width = 0;
  height = 0;
  moving: Animation | null = null;
  /** It fades already. */
  leaves = false;

  constructor(parent: Element, private readonly wide: number, private readonly high: number) {
    this.root = add(parent, "pop", "canvas");
    const ratio = Math.min(2.5, Math.max(1.5, devicePixelRatio) * zoom());
    Object.assign(this.root, { width: wide * ratio, height: high * ratio });
    Object.assign(this.root.style, { width: `${wide}px`, height: `${high}px`, margin: `${-high / 2}px 0 0 ${-wide / 2}px` });
    this.context = this.root.getContext("2d")!;
    this.context.scale(ratio, ratio);
    Object.assign(this.context, { lineCap: "round", lineJoin: "round" });
  }

  get isFree(): boolean {
    return !this.moving || this.moving.playState === "finished";
  }

  draw(lines: readonly Line[]): void {
    const { context: c, wide, high } = this;
    c.clearRect(0, 0, wide, high);
    const set = lines.map((line) => {
      const { letters, width } = setLine(line.text), full = width + 2 * LINE;
      const size = Math.min(line.size, wide / full), low = letters.some(({ sign }) => "gjpqy".includes(sign)) ? BOTTOM : 118;
      return { letters, size, tone: line.tone, wide: full * size, high: (low - TOP) * size };
    });
    this.width = Math.max(...set.map((line) => line.wide));
    this.height = set.reduce((sum, line) => sum + line.high, GAP * (set.length - 1));
    let y = (high - this.height) / 2;
    for (const { letters, size, tone, wide: full, high: tall } of set) {
      c.save();
      c.translate((wide - full) / 2 + LINE * size, y - TOP * size);
      c.scale(size, size);
      const fill = c.createLinearGradient(0, 0, 0, 105);
      COLOURS[tone].forEach((colour, i) => fill.addColorStop(i, colour));
      for (const [width, colour, down] of [[LINE + 13, "rgb(10 6 28 / 0.5)", 3], [LINE - 3, fill, 0]] as const) {
        c.lineWidth = width;
        c.strokeStyle = colour;
        for (const { path, x } of letters) {
          c.save();
          c.translate(x, down);
          c.stroke(pathOf(path));
          c.restore();
        }
      }
      c.restore();
      y += tall + GAP;
    }
    this.width *= zoom();
    this.height *= zoom();
  }
}

/** The part of a jelly that is liquid, and how much farther away a place is looked for each time. */
const POCKET = 0.62, STEP = 6;

/** How far a box around `a` is from a point, 0 if it holds it. */
const gapTo = (a: Point, { width, height }: Size, b: Point): number => Math.hypot(Math.max(0, Math.abs(a.x - b.x) - width / 2), Math.max(0, Math.abs(a.y - b.y) - height / 2));

const isNear = (a: Point, size: Size, danger: Danger): boolean => gapTo(a, size, danger) < FEAR * danger.reach;

/** How far two boxes are apart, below 0 if one lies over the other. */
const apart = (a: Point, { width, height }: Size, b: Point & Size): number => Math.max(Math.abs(a.x - b.x) - (width + b.width) / 2, Math.abs(a.y - b.y) - (height + b.height) / 2);

/**
 * Where something so large has room beside a jelly. The halves part to both sides of the blade, so the best place is
 * where the blade leaves, then where it came from, then above and below. The liquid between the halves goes on with the
 * blade and falls, and nothing may lie over it, nor over what else has popped up just now. If the only places left are
 * at a hazard, it is better not to be there at all.
 */
export function beside({ at, clear, way, flow, top }: Site, size: Size, room: Size, taken: readonly (Point & Size)[] = [], dangers: readonly Danger[] = []): Point | null {
  const [w, h] = [size.width / 2, size.height / 2], low = top + h, left = w + RIM, end = { x: at.x + flow.x, y: at.y + flow.y };
  let best: Point | null = null, widest = -Infinity;
  for (const { x, y } of [way, { x: -way.x, y: -way.y }, { x: 0, y: -1 }, { x: 0, y: 1 }]) {
    for (let reach = clear + Math.abs(x) * w + Math.abs(y) * h, i = 0; i < 25; i++, reach += STEP) {
      const spot = { x: Math.min(room.width - left, Math.max(left, at.x + x * reach)), y: Math.min(room.height - h - RIM, Math.max(low, at.y + y * reach)) };
      const free = Math.min(
        gapTo(spot, size, at) - clear, gapTo(spot, size, end) - POCKET * clear,
        ...taken.map((other) => apart(spot, size, other) - APART),
      );
      if (dangers.some((danger) => isNear(spot, size, danger))) continue;
      if (free > -1) return spot;
      if (free > widest) [best, widest] = [spot, free];
    }
  }
  return best;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Numbers and words that pop up at a cut. */
export class Pops {
  private readonly large: readonly Pop[];
  private readonly small: readonly Pop[];
  /** For something at the rim, which leaves the middle of the picture alone. */
  private readonly aside: Pop;
  private dangers: readonly Danger[] = [];

  constructor(private readonly parent: Element) {
    this.large = Array.from({ length: 3 }, () => new Pop(parent, 330, 110));
    this.small = Array.from({ length: 5 }, () => new Pop(parent, 110, 44));
    this.aside = new Pop(parent, 190, 66);
  }

  /**
   * In `site`, `clear` is how far from `at` there may be jelly, `way` where the blade goes, and `top` where the score and the
   * meter end. There is only ever one large one: a new one takes the place of the old. Returns null if there is no room.
   */
  show(lines: readonly Line[], site: Site, stays: number, again: Pop | null = null): Pop | null {
    const isLarge = lines[0]!.tone !== "gain", pool = isLarge ? this.large : this.small;
    // The one that has been there the longest makes room.
    const pop = again ?? pool.find(({ isFree }) => isFree) ?? pool.reduce((a, b) => (time(a) > time(b) ? a : b));
    if (isLarge) for (const other of this.large) if (other !== pop) this.dismiss(other);
    return this.put(pop, lines, site, stays, again !== null);
  }

  /** The same without taking anything away, for what is said once and is no part of what one looks at. */
  mention(lines: readonly Line[], site: Site, stays: number): void {
    this.put(this.aside, lines, site, stays, false);
  }

  private get all(): readonly Pop[] {
    return [...this.large, ...this.small, this.aside];
  }

  private put(pop: Pop, lines: readonly Line[], site: Site, stays: number, again: boolean): Pop | null {
    pop.draw(lines);
    const taken = this.all.filter((other) => other !== pop && !other.isFree && time(other) < FRESH);
    // What was there already and only says more now stays where one looks for it.
    const stands = again && !pop.isFree && pop.site === site && taken.every((other) => apart(pop, pop, other) > -2);
    if (!stands) {
      const place = beside(site, pop, { width: innerWidth, height: innerHeight }, taken, this.dangers);
      if (!place) return this.dismiss(pop), null;
      Object.assign(pop, place);
    }
    pop.site = site;
    const { x, y } = pop;
    pop.leaves = false;
    pop.moving = play(pop.root, isCalm() ? fades(x, y, zoom()) : rises(x, y, again ? 0.8 : 0.4, zoom()), { duration: stays });
    return pop;
  }

  /** Milliseconds until a word may come without taking another one away too soon. */
  get wait(): number {
    return Math.max(0, ...this.large.map((pop) => (pop.isFree || pop.leaves ? 0 : READS - time(pop))));
  }

  /** Words that could be read by now go. A timer and an animation can be a picture or two apart. */
  rest(): void {
    for (const pop of this.large) if (!pop.isFree && time(pop) > READS - 40) this.dismiss(pop);
  }

  /** What must not be covered, now and in a moment. What lies there already goes. */
  avoid(dangers: readonly Danger[]): void {
    this.dangers = dangers;
    if (dangers.length === 0) return;
    for (const pop of this.all) if (!pop.isFree && !pop.leaves && dangers.some((danger) => isNear(pop, pop, danger))) this.dismiss(pop);
  }

  /** Nothing of it belongs to what comes now. */
  clear(): void {
    for (const pop of this.all) this.dismiss(pop);
  }

  private dismiss(pop: Pop): void {
    if (pop.isFree || pop.leaves) return;
    pop.leaves = true;
    const { opacity, transform } = getComputedStyle(pop.root);
    pop.moving = play(pop.root, [{ opacity, transform }, { opacity: 0, transform }], { duration: LEAVES });
  }

  /** Drops, or beams of light, that fly from a cut to the meter, after `wait` milliseconds. */
  pour(from: Point, to: Point, colour: string, drops: HTMLElement[], time: number, wait: number): void {
    if (isCalm()) return;
    drops.forEach((drop, i) => {
      const side = (i - (drops.length - 1) / 2) * 46, bend = { x: from.x + side, y: from.y + 50 - 14 * i };
      drop.style.color = colour;
      const frames = Array.from({ length: 15 }, (_, k): Keyframe => {
        const t = k / 14, u = 1 - t, x = u * u * from.x + 2 * u * t * bend.x + t * t * to.x, y = u * u * from.y + 2 * u * t * bend.y + t * t * to.y;
        return { transform: `translate(${x}px, ${y}px) scale(${0.6 + 1.2 * u * t + 0.4 * u})`, opacity: t < 0.92 ? 1 : 0 };
      });
      play(drop, frames, { duration: time, delay: wait + 45 * i, easing: "cubic-bezier(0.5, 0, 0.75, 0.6)" });
    });
  }

  /** What is painted for the first time takes longer, so that happens before anybody plays. */
  warmUp(words: readonly string[]): void {
    for (const text of words) for (const { path } of setLine(text).letters) pathOf(path);
    for (const pop of this.all) pop.draw([{ text: "0", size: 0.2, tone: "word" }]);
    this.parent.getBoundingClientRect();
  }
}

const time = ({ moving }: Pop): number => Number(moving?.currentTime ?? 0);

const fades = (x: number, y: number, size: number): Keyframe[] => {
  const transform = `translate(${x}px, ${y}px) scale(${size})`;
  return [{ transform, opacity: 0 }, { transform, opacity: 1, offset: 0.1 }, { transform, opacity: 1, offset: 0.75 }, { transform, opacity: 0 }];
};

function rises(x: number, y: number, from: number, large: number): Keyframe[] {
  return Array.from({ length: 25 }, (_, i): Keyframe => {
    const t = i / 24, size = from + (1 - from) * jellyAt(Math.min(1, t * 1.6), 1.7), late = Math.max(0, (t - 0.68) / 0.32);
    return { transform: `translate(${x}px, ${y - 26 * t * t}px) scale(${large * size * (1 - 0.15 * late)})`, opacity: Math.min(1, 14 * t + 0.2) * (1 - late * late) };
  });
}

export type { Pop };
