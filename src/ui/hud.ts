import type { GameEvent, LiquidId, Spot } from "../game/contract";
import { GRAVITY, HEARTS, POINTS, SIZE, WORDS } from "../game/tuning";
import { sight, type Seen } from "../render";
import { pulse } from "../sound/tuning";
import { Digits } from "./digits";
import { add } from "./dom";
import { isCalm, jellyAt, play, spring, thud } from "./motion";
import { Pops, type Danger, type Line, type Point, type Pop, type Site } from "./pops";
import { CRACK, HEART, STAR } from "./shapes";

/** Drops of each liquid, as they look with light behind them. */
const DROPS: Record<LiquidId, string> = { cherry: "#ff3560", honey: "#ffb52e", raspberry: "#3f9dff" };
/**
 * How long drops fly to the meter, which rises when they get there, and when they start. Before that the liquid hangs
 * between the halves, and nobody should look at anything else.
 */
const POUR = 420, POUR_AFTER = 100;
/** The liquid in the air goes with the blade by this part of its speed, and falls so many metres, until one has read a number. */
const DRAWN = 0.022, FALLS = 0.5;
/** Beams that the star has gathered fly to the meter when it is cut. */
const BEAMS = 5, BEAM = "#ffe7a0";
/** Seconds ahead for which a hazard must stay free of numbers. */
const AHEAD = [0, 0.25, 0.5];
/** The number of cuts when weight comes back: how many are worth it, how long it swells, stands and flies to the score, and how small it is before and after. */
const FINALE = { least: 5, swells: 260, stands: 560, flies: 330, small: 0.3 } as const;
/** How much larger than the meter something counts as behind it. */
const BEHIND = 1.25;
/** How long a heart takes to break. */
const BREAKS = 500;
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

/** For what the star has caught, when that is not enough for a word of its own. It stands below the score, for so many milliseconds. */
const CAUGHT = "Caught", CAUGHT_STAYS = 850;
/** The meter beats with each of the three notes that lead to the end of weightless, for so many milliseconds. */
const PULSE = 190;

/** Score, hearts, the meter, and what pops up at a cut. */
export class Hud {
  readonly root: HTMLElement;
  private readonly score: Digits;
  private readonly hearts: HTMLElement[];
  private readonly star: HTMLElement;
  private readonly level: HTMLElement;
  private readonly bright: HTMLElement;
  private readonly rim: HTMLElement;
  private readonly sky: Digits;
  private readonly flash: HTMLElement;
  private readonly losses: HTMLElement[];
  private readonly drops: HTMLElement[][];
  private readonly beams: HTMLElement[];
  private readonly finale: Digits;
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
  private line: { count: number; pop: Pop | null; site: Site; until: number } | null = null;
  /** How large each jelly in the air is, in metres. */
  private readonly sizes = new Map<number, number>();
  /** Where the blade was last, and where it goes, one long. */
  private blade: Spot = { x: 0, y: 0 };
  private way: Point = { x: 1, y: 0 };
  private readonly timers = new Set<{ left: number; run(): void }>();
  private starAt: Point = { x: 0, y: 0 };
  private starSize = 0;
  private top = 0;
  /** Jellies that the star would catch now, and where it is. */
  private held = 0;
  private heldAt: Spot = { x: 0, y: 0 };
  /** Where each hazard was in the last picture, to know where it goes. */
  private readonly feared = new WeakMap<Seen, { x: number; y: number; vx: number; vy: number }>();
  private covered = false;

  constructor(parent: Element, private readonly half: () => Spot) {
    this.flash = add(parent, "flash");
    const pops = add(parent, "pops");
    this.root = add(parent, "hud");
    // Nothing but pictures, which a screen reader would list one by one.
    for (const one of [pops, this.root]) one.setAttribute("aria-hidden", "true");
    this.root.setAttribute("aria-hidden", "true");
    this.score = new Digits(this.root, "score", "plain", "left");

    this.star = add(this.root, "star");
    add(this.star, "halo");
    const glass = add(this.star, "glass");
    glass.style.clipPath = `path("${STAR}")`;
    this.level = add(glass, "level");
    this.bright = add(this.level, "bright");
    add(this.level, "wave");
    this.rim = add(this.star, "rim", "span", `<svg viewBox="0 0 100 100"><path d="${STAR}" stroke="#fff" stroke-opacity=".5" stroke-width="3.4" fill="#fff" fill-opacity=".05"/><path d="M29 41Q38 39 43 29" stroke="#fff" stroke-opacity=".85" stroke-width="4.5" stroke-linecap="round" fill="none"/></svg>`);
    this.sky = new Digits(this.root, "sky", "plain", "centre");

    const row = add(this.root, "hearts");
    const half2 = (side: string, points: string) => `<svg class="${side}" viewBox="0 0 100 100"><clipPath id="heart-${side}"><path d="${points}"/></clipPath><g clip-path="url(#heart-${side})"><path d="${HEART}" fill="url(#heart-fill)"/><path d="M20 34Q20 21 32 20" stroke="#fff" stroke-opacity=".75" stroke-width="7" stroke-linecap="round" fill="none"/></g></svg>`;
    add(row, "paint", "span", `<svg width="0" height="0"><linearGradient id="heart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5c8a"/><stop offset="1" stop-color="#e3174f"/></linearGradient></svg>`);
    const heart = `<svg class="empty" viewBox="0 0 100 100"><path d="${HEART}" fill="#fff" fill-opacity=".07" stroke="#fff" stroke-opacity=".3" stroke-width="5"/></svg>${half2("one", `M50 0H-20V100H50${CRACK.split("L").slice(1).reverse().map((at) => `L${at}`).join("")}Z`)}${half2("two", `M50 0${CRACK}H120V0Z`)}`;
    this.hearts = Array.from({ length: HEARTS }, () => add(row, "heart", "span", heart));
    this.losses = Array.from({ length: 2 }, () => add(pops, "heart loss", "span", heart));

    this.pops = new Pops(pops);
    this.drops = Array.from({ length: POURS }, () => Array.from({ length: DROPS_EACH }, () => add(pops, "drop")));
    this.beams = Array.from({ length: BEAMS }, () => add(pops, "drop beam"));
    this.finale = new Digits(pops, "finale", "plain", "centre");
    this.reset();
    this.fit();
  }

  /** The window has another size. */
  fit(): void {
    const box = this.star.getBoundingClientRect();
    this.starAt = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    this.starSize = box.width;
    this.top = box.bottom;
  }

  warmUp(): void {
    this.pops.warmUp([CAUGHT, ...Object.values(WORDS).flat(), "0123456789+×"]);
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
    if (real > 0) this.watch(real);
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

  /** Keeps out of the way of what flies. */
  private watch(real: number): void {
    const half = this.half(), metre = innerHeight / (2 * half.y), dangers: Danger[] = [];
    let covered = false;
    for (let i = 0; i < sight.count; i++) {
      const one = sight.all[i]!, { x, y, reach, isWhole, isHazard } = one;
      if (!isWhole) continue;
      const at = this.pointOf(one);
      covered ||= Math.hypot(at.x - this.starAt.x, at.y - this.starAt.y) < (reach * metre + this.starSize / 2) / BEHIND;
      if (!isHazard) continue;
      const last = this.feared.get(one), near = last && Math.hypot(x - last.x, y - last.y) < 0.6, vx = near ? (x - last.x) / real : 0, vy = near ? (y - last.y) / real : 0;
      this.feared.set(one, { x, y, vx, vy });
      const falls = this.floating ? 0 : GRAVITY * half.y;
      for (const t of AHEAD) dangers.push({ ...this.pointOf({ x: x + vx * t, y: y + vy * t - (falls * t * t) / 2 }), reach: reach * metre });
    }
    this.pops.avoid(dangers);
    if (covered === this.covered) return;
    this.covered = covered;
    this.root.classList.toggle("covered", covered);
  }

  hear(events: readonly GameEvent[]): void {
    // The cut of the star is paid before the world lets go, and only its own number is one too many then.
    const opens = events.findIndex((event) => event.kind === "rush" && event.phase === "start"), own = events.findLastIndex((event, i) => i < opens && event.kind === "score" && event.why === "cut");
    let isOver = false, site: Site | null = null, wasCut: Extract<GameEvent, { kind: "cut" }> | null = null;
    for (const [i, event] of events.entries()) {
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
          site = this.site(event.nick, this.clearOf(event.id, event.whole), event.speed);
          if (this.floating && !event.hazard && event.depth <= POINTS.cuts) this.count(++this.skyCuts);
          break;
        case "round":
          if (event.phase === "ready") this.reset();
          if (event.phase === "over") isOver = true;
          break;
        case "score":
          this.gain(event, site ?? this.site(event.at, this.clearOf(-1, 1)), i === own);
          break;
        case "combo":
          this.combo(event.count, site ?? this.site(event.at, this.clearOf(-1, 1)), this.floating || opens >= 0);
          break;
        case "hold":
          this.held = Math.min(BEAMS, event.count);
          this.heldAt = event.at;
          break;
        case "charge":
          this.fill(event.level, wasCut);
          break;
        case "rush":
          this.rush(event.phase, event.seconds, event.cuts ?? this.skyCuts, wasCut);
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
    // The card says it all now.
    if (isOver) this.quiet();
  }

  /** Takes away what still speaks of the moment before. */
  private quiet(): void {
    this.line = null;
    this.timers.clear();
    this.pops.clear();
    for (const one of this.finale.root.getAnimations()) one.cancel();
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

  private site(at: Spot, clear: number, speed = 0): Site {
    const metre = innerHeight / (2 * this.half().y), { way, top } = this, drawn = DRAWN * speed * metre;
    return { at: this.pointOf(at), clear, way, top, flow: { x: way.x * drawn, y: way.y * drawn + (this.floating ? 0 : FALLS * metre) } };
  }

  /** As it is before a round. */
  reset(): void {
    this.quiet();
    this.sizes.clear();
    this.held = 0;
    this.score.set(0);
    this.charge = 0;
    this.floating = false;
    this.root.classList.remove("floating");
    for (const node of [this.level, this.bright]) node.getAnimations().forEach((one) => one.cancel());
    this.show(0, 0);
    this.owned = HEARTS;
    this.setHearts(HEARTS);
  }

  private gain({ score, gain, word, why }: Extract<GameEvent, { kind: "score" }>, site: Site, isQuiet: boolean): void {
    this.score.set(score);
    if (gain > 0) play(this.score.root, isCalm() ? [] : thud(Math.min(0.3, 0.05 + gain / 400)), { duration: 420 });
    const line = this.line, isLine = why === "line" && line !== null;
    // Weightless, the number of cuts is the only one that counts.
    const more: Line[] = gain && (!this.floating || why === "catch") ? [{ text: `+${gain}`, size: 0.21, tone: "gain" }] : [];
    if (isLine) {
      this.line = null;
      const text = word ?? `×${line.count}`;
      if (word || !this.floating) this.pops.show([{ text, size: sized(word ? 0.34 : 0.4), tone: word ? "word" : "combo" }, ...more], line.site, word ? 1150 : 800, line.pop);
    } else if (word && why === "extra") {
      // The number of cuts comes first, and then the sky is really clear.
      const { swells, stands, flies } = FINALE;
      this.after((swells + stands + flies) / 1000, () => this.tell([{ text: word, size: sized(0.34), tone: "word" }, ...more], { ...site, clear: 0, way: { x: 0, y: 0 }, flow: { x: 0, y: 0 } }));
    } else if (word) this.tell([{ text: word, size: sized(0.34), tone: "word" }, ...more], site);
    else if (why === "catch") this.mentionCatch(gain);
    // In a line only the line counts.
    else if (gain > TELL && !this.floating && !line && !isQuiet) this.pops.show([{ text: `+${gain}`, size: 0.2, tone: "gain" }], site, 620);
  }

  /** The star opens in clear space, so the reward stands where the points are, and what was said before goes. */
  private mentionCatch(gain: number): void {
    const { top, pops } = this, nowhere: Point = { x: 0, y: 0 };
    pops.mention([{ text: CAUGHT, size: sized(0.24), tone: "word" }, { text: `+${gain}`, size: 0.17, tone: "gain" }], { at: { x: 0, y: top }, clear: 0, way: nowhere, flow: nowhere, top }, CAUGHT_STAYS);
    this.after(pops.wait / 1000, () => pops.rest());
  }

  /** A word waits until the one before it could be read. */
  private tell(lines: readonly Line[], site: Site): void {
    const { wait } = this.pops;
    if (wait > 0) this.after(wait / 1000, () => this.pops.show(lines, site, 1050));
    else this.pops.show(lines, site, 1050);
  }

  private combo(count: number, site: Site, isSky: boolean): void {
    const again = this.line?.pop ?? null;
    // It grows with the line, up to where it would be in the way. Two are nothing special where everything hangs.
    const pop = isSky && count < 3 ? null : this.pops.show([{ text: `×${count}`, size: sized(Math.min(0.62, 0.3 + 0.06 * count)), tone: "combo" }], site, 750, again);
    this.line = { count, pop, site, until: this.clock + LINE_LASTS };
  }

  /** What was in the jelly flies to the star, and the star fills when it is there. */
  private fill(level: number, cut: { nick: Spot; liquid: LiquidId | null } | null): void {
    const rose = level > this.charge;
    this.charge = level;
    if (!rose || !cut?.liquid) return void (this.floating || this.show(level, 0));
    const drops = this.drops[this.poured++ % POURS]!;
    this.pops.pour(this.pointOf(cut.nick), this.starAt, DROPS[cut.liquid], drops, POUR, POUR_AFTER);
    this.after((POUR_AFTER + POUR) / 1000, () => {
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
  private rush(phase: "start" | "ending" | "end", seconds: number, cuts: number, cut: { nick: Spot } | null): void {
    if (phase === "start") {
      this.gather(cut);
      this.floating = true;
      this.skyCuts = 0;
      this.count(0);
      this.star.classList.remove("full");
      for (const node of [this.level, this.bright]) node.getAnimations().forEach((one) => one.cancel());
      this.filled = 1;
      // The first moment of it is slow.
      this.lasts = seconds + HUSH;
      this.root.classList.remove("poured");
    } else if (phase === "ending") {
      this.lasts = seconds;
      this.countDown(seconds);
    }
    else {
      this.floating = false;
      this.show(this.charge, 700);
      this.sum(cuts);
    }
    this.root.classList.toggle("floating", this.floating);
  }

  /** Three beats of the meter with the three notes, the last one right before everything falls. */
  private countDown(seconds: number): void {
    const step = Math.min(pulse.countStep, seconds / pulse.warning.length);
    pulse.warning.forEach((_, i) => this.after(seconds - step * (pulse.warning.length - i), () => {
      if (!this.floating || isCalm()) return;
      play(this.rim, [{ transform: "scale(1)" }, { transform: "scale(1.2)", offset: 0.25 }, { transform: "scale(1)" }], { duration: PULSE, easing: "ease-out" });
    }));
  }

  /** The beams that the star had fly to the meter, which lasts longer for each. */
  private gather(cut: { nick: Spot } | null): void {
    const beams = this.beams.slice(0, this.held);
    this.held = 0;
    if (beams.length === 0) return;
    this.pops.pour(this.pointOf(cut?.nick ?? this.heldAt), this.starAt, BEAM, beams, POUR, 0);
    beams.forEach((_, i) => this.after((POUR + 45 * i) / 1000, () => isCalm() || play(this.star, thud(0.18), { duration: 420 })));
  }

  /** What it was good for: the number of cuts swells in the middle, and goes into the score. */
  private sum(cuts: number): void {
    if (cuts < FINALE.least) return;
    const { finale, score } = this, { swells, stands, flies, small } = FINALE, all = swells + stands + flies;
    this.pops.clear();
    // It is one number that moves, so the one it comes from is gone at once.
    this.root.classList.add("poured");
    finale.set(cuts);
    const from = this.starAt, middle = { x: innerWidth / 2, y: innerHeight * 0.36 }, box = score.root.getBoundingClientRect(), to = { x: box.x + 0.15 * box.width, y: box.y + box.height / 2 };
    const at = (x: number, y: number, large: number, opacity = 1): Keyframe => ({ transform: `translate(${x}px, ${y}px) scale(${large})`, opacity });
    if (isCalm()) return void play(finale.root, [at(middle.x, middle.y, 1, 0), { ...at(middle.x, middle.y, 1), offset: 0.15 }, { ...at(middle.x, middle.y, 1), offset: 0.8 }, at(middle.x, middle.y, 1, 0)], { duration: all });
    const frames = Array.from({ length: 49 }, (_, i): Keyframe => {
      const now = (all * i) / 48, up = jellyAt(Math.min(1, now / (swells + 0.7 * stands)), 1.6), go = Math.max(0, (now - swells - stands) / flies) ** 2;
      const x = from.x + (middle.x - from.x) * Math.min(1, up), y = from.y + (middle.y - from.y) * Math.min(1, up);
      return at(x + (to.x - x) * go, y + (to.y - y) * go, (small + (1 - small) * up) * (1 - go) + small * go, go > 0.96 ? 0 : 1);
    });
    play(finale.root, frames, { duration: all });
    this.after(all / 1000, () => play(score.root, thud(0.42), { duration: 620 }));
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
    // It is as large as it gets at once and breaks. One that grows looks like a gift.
    const place = (size: number): Keyframe => ({ transform: `translate(${px}px, ${py}px) scale(${size})`, opacity: 1 });
    play(loss, [place(2.3), { ...place(1.9), offset: 0.3 }, place(1.9)], { duration: BREAKS, id: "place" });
    this.split(loss, BREAKS);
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
      if (i >= left && i < this.left) this.split(heart, BREAKS);
      else if (i < left && i >= this.left) {
        for (const part of heart.querySelectorAll(".one, .two")) part.getAnimations().forEach((one) => one.cancel());
        play(heart, spring((p) => ({ transform: `scale(${p})` })), { duration: 700 });
      }
      heart.classList.toggle("last", left === 1 && i === 0);
    });
    this.left = left;
  }

  /** Two halves that fall apart. */
  private split(heart: Element, duration: number): void {
    for (const [name, side] of [["one", -1], ["two", 1]] as const) {
      const frames = Array.from({ length: 13 }, (_, i): Keyframe => {
        // There is a gap from the first picture on.
        const t = i / 12, apart = 9 + 32 * t;
        return { transform: isCalm() ? "none" : `translate(${side * apart}%, ${-50 * t + 190 * t * t}%) rotate(${side * (8 + 46 * t)}deg)`, opacity: 1 - t ** 3 };
      });
      play(heart.querySelector(`.${name}`)!, frames, { duration, fill: "forwards" });
    }
  }
}
