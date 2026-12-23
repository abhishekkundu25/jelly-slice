import type { GameEvent, LiquidId, Spot } from "../game/contract";
import { COMBO, HEARTS, POINTS, SIZE, WORDS } from "../game/tuning";
import { Digits } from "./digits";
import { add } from "./dom";
import { isCalm, jellyAt, play, spring, thud } from "./motion";
import { Pops, type Line, type Point, type Pop, type Site } from "./pops";
import { CRACK, HEART, STAR } from "./shapes";

/** Drops of each liquid, as they look with light behind them. */
const DROPS: Record<LiquidId, string> = { cherry: "#ff3560", honey: "#ffb52e", raspberry: "#3f9dff" };
/** How long drops fly to the meter, which rises when they get there. */
const POUR = 420;
/** Seconds in which a heart comes back. */
const COMES = 0.8;
/** By how much the slow start of weightless makes it longer. */
const HUSH = 0.25;
const POURS = 3, DROPS_EACH = 3;
/** A gain smaller than this says nothing. */
const TELL = 9;
/** Real seconds in which a line of jellies is still the same one. */
const LINE_LASTS = 0.7;

/** Words are smaller where the picture is narrow. */
const sized = (size: number): number => size * Math.min(1, Math.max(0.8, innerWidth / 520));

const lineWords: readonly string[] = [...WORDS.lines, WORDS.sweethearts];

/** Score, hearts, the meter, and what pops up at a cut. */
export class Hud {
  readonly root: HTMLElement;
  private readonly score: Digits;
  private readonly hearts: HTMLElement[];
  private readonly star: HTMLElement;
  private readonly level: HTMLElement;
  private readonly bright: HTMLElement;
  private readonly sky: Digits;
  private readonly flash: HTMLElement;
  private readonly losses: HTMLElement[];
  private readonly drops: HTMLElement[][];
  private readonly pops: Pops;

  /** Hearts that are shown, and those there are. One that comes back is still on its way. */
  private left = HEARTS;
  private owned = HEARTS;
  private charge = 0;
  private filled = 0;
  /** Seconds until gravity comes back. */
  private lasts = 0;
  private skyCuts = 0;
  private floating = false;
  private poured = 0;
  private lost = 0;
  private clock = 0;
  /** The line of jellies that is being cut. */
  private line: { count: number; pop: Pop; at: Spot; until: number } | null = null;
  /** How large each jelly in the air is, in metres. */
  private readonly sizes = new Map<number, number>();
  /** Where the blade was last, and where it goes, one long. */
  private blade: Spot = { x: 0, y: 0 };
  private way: Point = { x: 1, y: 0 };
  private readonly timers = new Set<{ left: number; run(): void }>();
  private starAt: Point = { x: 0, y: 0 };
  private top = 0;

  constructor(parent: Element, private readonly half: () => Spot) {
    this.flash = add(parent, "flash");
    const pops = add(parent, "pops");
    this.root = add(parent, "hud");
    this.root.setAttribute("aria-hidden", "true");
    this.score = new Digits(this.root, "score", "plain", "left");

    this.star = add(this.root, "star");
    add(this.star, "halo");
    const glass = add(this.star, "glass");
    glass.style.clipPath = `path("${STAR}")`;
    this.level = add(glass, "level");
    this.bright = add(this.level, "bright");
    add(this.level, "wave");
    add(this.star, "rim", "span", `<svg viewBox="0 0 100 100"><path d="${STAR}" stroke="#fff" stroke-opacity=".5" stroke-width="3.4" fill="#fff" fill-opacity=".05"/><path d="M29 41Q38 39 43 29" stroke="#fff" stroke-opacity=".85" stroke-width="4.5" stroke-linecap="round" fill="none"/></svg>`);
    this.sky = new Digits(this.root, "sky", "plain", "centre");

    const row = add(this.root, "hearts");
    const half2 = (side: string, points: string) => `<svg class="${side}" viewBox="0 0 100 100"><clipPath id="heart-${side}"><path d="${points}"/></clipPath><g clip-path="url(#heart-${side})"><path d="${HEART}" fill="url(#heart-fill)"/><path d="M20 34Q20 21 32 20" stroke="#fff" stroke-opacity=".75" stroke-width="7" stroke-linecap="round" fill="none"/></g></svg>`;
    add(row, "paint", "span", `<svg width="0" height="0"><linearGradient id="heart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5c8a"/><stop offset="1" stop-color="#e3174f"/></linearGradient></svg>`);
    const heart = `<svg class="empty" viewBox="0 0 100 100"><path d="${HEART}" fill="#fff" fill-opacity=".07" stroke="#fff" stroke-opacity=".3" stroke-width="5"/></svg>${half2("one", `M50 0H-20V100H50${CRACK.split("L").slice(1).reverse().map((at) => `L${at}`).join("")}Z`)}${half2("two", `M50 0${CRACK}H120V0Z`)}`;
    this.hearts = Array.from({ length: HEARTS }, () => add(row, "heart", "span", heart));
    this.losses = Array.from({ length: 2 }, () => add(pops, "heart loss", "span", heart));

    this.pops = new Pops(pops);
    this.drops = Array.from({ length: POURS }, () => Array.from({ length: DROPS_EACH }, () => add(pops, "drop")));
    this.reset();
    this.fit();
  }

  /** The window has another size. */
  fit(): void {
    const box = this.star.getBoundingClientRect();
    this.starAt = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    this.top = box.bottom;
  }

  warmUp(): void {
    this.pops.warmUp([...lineWords, ...Object.values(WORDS).flat(), "0123456789+×"]);
  }

  private pointOf({ x, y }: Spot): Point {
    const half = this.half();
    return { x: (innerWidth * (1 + x / half.x)) / 2, y: (innerHeight * (1 - y / half.y)) / 2 };
  }

  private after(seconds: number, run: () => void): void {
    this.timers.add({ left: seconds, run });
  }

  /** `real` seconds that the world went on, so that nothing comes while it stands still. */
  frame(real: number): void {
    this.clock += real;
    if (this.line && this.clock > this.line.until) this.line = null;
    if (this.floating && this.lasts > 0) {
      // By the clock of the game, and so that it is empty at the end, whatever happens on the way.
      this.filled *= Math.max(0, 1 - real / this.lasts);
      this.lasts -= real;
      this.slide([this.filled], 0);
    }
    for (const timer of this.timers) {
      timer.left -= real;
      if (timer.left > 0) continue;
      this.timers.delete(timer);
      timer.run();
    }
  }

  hear(events: readonly GameEvent[]): void {
    let clear = 0, wasCut: Extract<GameEvent, { kind: "cut" }> | null = null;
    for (const event of events) {
      switch (event.kind) {
        case "tossed":
          this.sizes.set(event.id, event.size);
          break;
        case "lost":
          this.sizes.delete(event.id);
          break;
        case "stroke":
        case "blade":
          this.follow(event.at, event.kind === "stroke" && event.phase === "start");
          break;
        case "cut":
          this.follow(event.at, false);
          wasCut = event;
          clear = this.clearOf(event.id, event.whole);
          if (this.floating && !event.hazard && event.depth <= POINTS.cuts) this.count(++this.skyCuts);
          break;
        case "round":
          if (event.phase === "ready") this.reset();
          break;
        case "score":
          this.gain(event.score, event.gain, event.word, event.at, clear);
          break;
        case "combo":
          this.combo(event.count, event.at, clear);
          break;
        case "charge":
          this.fill(event.level, wasCut);
          break;
        case "rush":
          this.rush(event.phase, event.seconds);
          break;
        case "miss":
        case "ouch":
          this.lose(event);
          break;
        case "heart":
          this.win(event);
          break;
      }
    }
  }

  /** Pixels around a cut that the jelly may fill. */
  private clearOf(id: number, whole: number): number {
    const size = this.sizes.get(id) ?? 1;
    return (Math.cbrt(whole) * size * SIZE.mould.pudding * innerHeight) / (2 * this.half().y);
  }

  private follow(at: Spot, isNew: boolean): void {
    const x = at.x - this.blade.x, y = this.blade.y - at.y, far = Math.hypot(x, y);
    // From a short way one cannot tell.
    if (!isNew && far < 0.3) return;
    if (!isNew) this.way = { x: x / far, y: y / far };
    this.blade = at;
  }

  private site(at: Spot, clear: number): Site {
    return { at: this.pointOf(at), clear, way: this.way, top: this.top };
  }

  /** As it is before a round. */
  reset(): void {
    this.timers.clear();
    this.sizes.clear();
    this.line = null;
    this.score.set(0);
    this.charge = 0;
    this.floating = false;
    this.root.classList.remove("floating");
    for (const node of [this.level, this.bright]) node.getAnimations().forEach((one) => one.cancel());
    this.show(0, 0);
    this.owned = HEARTS;
    this.setHearts(HEARTS);
  }

  private gain(score: number, gain: number, word: string | null, at: Spot, clear: number): void {
    this.score.set(score);
    if (gain > 0) play(this.score.root, isCalm() ? [] : thud(Math.min(0.3, 0.05 + gain / 400)), { duration: 420 });
    const line = this.line, paid = line && gain === COMBO.pays[Math.min(line.count - 2, COMBO.pays.length - 1)];
    if (line && (paid || (word && lineWords.includes(word)))) {
      this.line = null;
      const lines: Line[] = [{ text: word ?? `×${line.count}`, size: sized(word ? 0.34 : 0.4), tone: word ? "word" : "combo" }, { text: `+${gain}`, size: 0.21, tone: "gain" }];
      this.pops.show(lines, this.site(line.at, clear || this.clearOf(-1, 1)), word ? 1150 : 800, line.pop);
    } else if (word) {
      const lines: Line[] = [{ text: word, size: sized(0.34), tone: "word" }];
      if (gain) lines.push({ text: `+${gain}`, size: 0.21, tone: "gain" });
      this.pops.show(lines, this.site(at, clear), 1050);
      // In a line only the line counts.
    } else if (gain > TELL && !this.floating && !line) this.pops.show([{ text: `+${gain}`, size: 0.2, tone: "gain" }], this.site(at, clear), 620);
  }

  private combo(count: number, at: Spot, clear: number): void {
    const again = this.line?.pop ?? null;
    // It grows with the line, up to where it would be in the way.
    const pop = this.pops.show([{ text: `×${count}`, size: sized(Math.min(0.62, 0.3 + 0.06 * count)), tone: "combo" }], this.site(at, clear), 750, again);
    this.line = { count, pop, at, until: this.clock + LINE_LASTS };
  }

  /** What was in the jelly flies to the star, and the star fills when it is there. */
  private fill(level: number, cut: { at: Spot; liquid: LiquidId | null } | null): void {
    const rose = level > this.charge;
    this.charge = level;
    if (!rose || !cut?.liquid) return void (this.floating || this.show(level, 0));
    const drops = this.drops[this.poured++ % POURS]!;
    this.pops.pour(this.pointOf(cut.at), this.starAt, DROPS[cut.liquid], drops, POUR);
    this.after(POUR / 1000, () => {
      if (!isCalm()) play(this.star, thud(0.22), { duration: 620 });
      if (!this.floating) this.show(level, 650);
    });
  }

  /** The liquid in the star moves up behind its glass, and swings a little there. */
  private show(level: number, time: number): void {
    const from = this.filled, at = (p: number) => from + (level - from) * p;
    this.filled = level;
    this.star.classList.toggle("full", level >= 1);
    this.star.style.setProperty("--level", String(level));
    this.slide(time > 0 && !isCalm() ? Array.from({ length: 25 }, (_, i) => at(jellyAt(i / 24, 1.8))) : [level], time);
  }

  /** The colours stand still while the level moves, so the inside goes the other way. */
  private slide(levels: readonly number[], duration: number): void {
    // A little of it shows when it is empty, and full is above the tip.
    const lift = (level: number) => 92 - 96 * level;
    for (const [node, side] of [[this.level, 1], [this.bright, -1]] as const) {
      const at = (level: number) => `translateY(${side * lift(level)}px)`;
      node.style.transform = at(levels.at(-1)!);
      if (levels.length > 1) play(node, levels.map((level) => ({ transform: at(level) })), { duration, easing: "linear" });
    }
  }

  /** While nothing falls, the star runs out, and tells how long it lasts. */
  private rush(phase: "start" | "ending" | "end", seconds: number): void {
    if (phase === "start") {
      this.floating = true;
      this.skyCuts = 0;
      this.count(0);
      this.star.classList.remove("full");
      for (const node of [this.level, this.bright]) node.getAnimations().forEach((one) => one.cancel());
      this.filled = 1;
      // The first moment of it is slow.
      this.lasts = seconds + HUSH;
    } else if (phase === "ending") this.lasts = seconds;
    else {
      this.floating = false;
      this.show(this.charge, 700);
    }
    this.root.classList.toggle("floating", this.floating);
    this.root.classList.toggle("ending", phase === "ending");
  }

  private count(cuts: number): void {
    this.sky.set(cuts);
    this.root.classList.toggle("cutting", cuts > 0);
    if (cuts && !isCalm()) play(this.sky.root, thud(0.25), { duration: 380 });
  }

  private lose({ kind, at, left }: Extract<GameEvent, { kind: "miss" | "ouch" }>): void {
    this.line = null;
    if (left === this.owned && kind === "ouch") return this.shine("ouch", 0.5);
    this.owned = left;
    this.setHearts(left);
    this.shine(kind, kind === "ouch" ? 1 : 0.75);
    // Where it was lost, one sees what it was.
    const { x, y } = this.pointOf(at), edge = 46, loss = this.losses[this.lost++ % this.losses.length]!;
    const px = Math.min(innerWidth - edge, Math.max(edge, x)), py = Math.min(innerHeight - edge, Math.max(this.top + edge, y));
    play(loss, spring((p) => ({ transform: `translate(${px}px, ${py}px) scale(${0.3 + 1.5 * p})` }), 1.3), { duration: 420, fill: "forwards", id: "place" });
    play(loss, [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 1000, id: "fade" });
    this.split(loss, 260, 700);
  }

  /** A heart that comes back flies to its place. */
  private win({ at, left }: Extract<GameEvent, { kind: "heart" }>): void {
    this.owned = left;
    const from = this.pointOf(at), place = this.hearts[left - 1]!.getBoundingClientRect(), to = { x: place.x + place.width / 2, y: place.y + place.height / 2 };
    const heart = this.losses[this.lost++ % this.losses.length]!;
    for (const part of heart.querySelectorAll(".one, .two")) part.getAnimations().forEach((one) => one.cancel());
    const frames = Array.from({ length: 25 }, (_, i): Keyframe => {
      const t = i / 24, go = Math.max(0, (t - 0.45) / 0.55) ** 2, size = 2.4 * jellyAt(Math.min(1, 2 * t), 1.4);
      return { transform: `translate(${from.x + (to.x - from.x) * go}px, ${from.y + (to.y - from.y) * go}px) scale(${size + (1 - size) * go})`, opacity: 1 };
    });
    if (!isCalm()) play(heart, frames, { duration: 1000 * COMES, id: "place" });
    this.after(isCalm() ? 0 : COMES, () => this.setHearts(this.owned));
  }

  private shine(kind: string, strength: number): void {
    this.flash.classList.toggle("low", kind === "miss");
    play(this.flash, [{ opacity: 0 }, { opacity: strength, offset: 0.12 }, { opacity: 0 }], { duration: 620 });
  }

  private setHearts(left: number): void {
    this.hearts.forEach((heart, i) => {
      if (i >= left && i < this.left) this.split(heart, 0, 620);
      else if (i < left && i >= this.left) {
        for (const part of heart.querySelectorAll(".one, .two")) part.getAnimations().forEach((one) => one.cancel());
        play(heart, spring((p) => ({ transform: `scale(${p})` })), { duration: 700 });
      }
      heart.classList.toggle("last", left === 1 && i === 0);
    });
    this.left = left;
  }

  /** Two halves that fall apart. */
  private split(heart: Element, delay: number, duration: number): void {
    for (const [name, side] of [["one", -1], ["two", 1]] as const) {
      const frames = Array.from({ length: 13 }, (_, i): Keyframe => {
        const t = i / 12;
        return { transform: isCalm() ? "none" : `translate(${side * 30 * t}%, ${-60 * t + 190 * t * t}%) rotate(${side * 50 * t}deg)`, opacity: 1 - t ** 3 };
      });
      play(heart.querySelector(`.${name}`)!, frames, { duration, delay, fill: "forwards" });
    }
  }
}
