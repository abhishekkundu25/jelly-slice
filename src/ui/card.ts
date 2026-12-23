import type { Records, Tally } from "../game/records";
import { Digits } from "./digits";
import { add } from "./dom";
import { jellyLine, TINTS } from "./jelly";
import { isCalm, play, spring, thud } from "./motion";

export interface Result {
  readonly tally: Readonly<Tally>;
  readonly broken: readonly string[];
  /** The best score before this round. */
  readonly before: number;
  readonly best: Records["best"];
  readonly isDaily: boolean;
}

/** Seconds until the score begins to count, and that it takes for a small and for a large one. */
const WAIT = 0.1, COUNTS = [0.4, 0.65] as const;
/** The part of the record from which one wants to know how much was missing. */
const CLOSE = 0.7;

export const number = (value: number): string => Math.round(value).toLocaleString("en").replaceAll(",", "\u2009");

/**
 * The one thing about a round that is most worth telling: a record that it broke, one that it nearly broke, or what was
 * best. `pictured` is how many jellies the photograph shows in one stroke, or 0. It says that already, so of two things
 * that are worth as much the other one is told.
 */
export function highlight({ tally, broken, best }: Pick<Result, "tally" | "broken" | "best">, pictured = 0): { readonly text: string; readonly isBest: boolean } {
  const all = [
    { name: "line", least: 3, text: `${tally.line} in one stroke` },
    { name: "sky", least: 8, text: `${tally.sky} cuts weightless` },
    { name: "clean", least: 4, text: `${tally.clean} clean cuts in a row` },
  ] as const;
  const worth = all
    .filter(({ name, least }) => tally[name] >= least)
    .map((one) => {
      const isBest = broken.includes(one.name), share = tally[one.name] / Math.max(1, best[one.name]);
      // One that is as good as the record comes after one that wants a little more.
      return { ...one, isBest, share, worth: isBest || share === 1 ? 0 : share, isSaid: one.name === "line" && pictured === tally.line };
    })
    // Without a record, and far from one, the line would only say once more what stands below the picture.
    .sort((a, b) => Number(b.isBest) - Number(a.isBest) || Number(a.isSaid && a.worth < CLOSE) - Number(b.isSaid && b.worth < CLOSE) || b.worth - a.worth)[0];
  if (!worth) return { text: tally.cut === 0 ? "" : tally.cut === 1 ? "1 jelly cut" : `${tally.cut} jellies cut`, isBest: false };
  const { text, name, isBest, share } = worth;
  return { text: isBest ? `${text}, a new best` : share >= CLOSE ? `${text}, best ${best[name]}` : text, isBest };
}

/** What stands under the bar. */
export function verdict(score: number, before: number, isDaily = false): string {
  const best = isDaily ? "today's best" : "your best";
  if (before <= 0) return "";
  if (score > before) return `${number(before)} before`;
  if (score === before) return `Exactly ${best}`;
  return score >= CLOSE * before ? `${number(before - score)} short of ${best}` : `Best ${number(before)}`;
}

/** The end of a round. */
export class Card {
  readonly root: HTMLElement;
  private readonly score: Digits;
  private readonly bar: HTMLElement;
  private readonly level: HTMLElement;
  private readonly party: HTMLElement;
  private readonly note: HTMLElement;
  private readonly told: HTMLElement;
  private readonly photo: HTMLElement;
  private readonly caption: HTMLElement;
  private result: Result | null = null;
  private time = 0;
  private long = 1;
  private passed = false;
  private line = 0;

  /** `picture` is that of the longest line. `onRecord` is when a number that beats the record stands still. */
  constructor(parent: Element, picture: HTMLElement, private readonly onRecord: () => void) {
    this.root = add(parent, "card");
    this.party = add(this.root, "party");
    this.party.append(jellyLine("new best", TINTS.grape));
    this.score = new Digits(this.root, "total", "jelly", "centre");
    this.bar = add(this.root, "bar");
    this.level = add(this.bar, "level");
    this.note = add(this.root, "note", "p");
    this.told = add(this.root, "told", "p");
    this.photo = add(parent, "photo");
    this.photo.append(picture);
    this.caption = add(this.photo, "", "p");
  }

  /** Seconds until its number stands still. */
  get lasts(): number {
    return WAIT + this.long;
  }

  /** `line` is how many jellies the picture shows, or 0 if there is none. */
  show(result: Result, line: number): void {
    const { tally, before, isDaily } = result, best = highlight(result, line);
    Object.assign(this, { result, time: 0, passed: false, long: COUNTS[0] + (COUNTS[1] - COUNTS[0]) * Math.min(1, tally.score / 3000) });
    this.score.set(0);
    this.party.style.opacity = "0";
    this.level.style.transform = "translateX(-100%)";
    this.note.textContent = verdict(tally.score, before, isDaily);
    this.bar.hidden = before <= 0;
    this.told.textContent = best.text;
    this.told.classList.toggle("best", best.isBest);
    this.root.classList.add("shown");
    this.caption.textContent = `${line} in one stroke`;
    this.line = line;
    play(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    play(this.score.root, spring((p) => ({ transform: `translateY(${-40 * (1 - p)}px) scale(${0.7 + 0.3 * p})` })), { duration: 600 });
    for (const text of [this.note, this.told]) play(text, [{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], { duration: 1000 * (WAIT + this.long) + 160 });
  }

  hide(): void {
    if (!this.result) return;
    this.result = null;
    for (const one of [this.root, this.photo]) {
      if (one.classList.contains("shown")) play(one, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });
      one.classList.remove("shown");
    }
  }

  /** Counts up, fast at first and slower and slower. */
  frame(real: number): void {
    if (!this.result) return;
    const { tally: { score }, before } = this.result, end = this.lasts;
    if (this.time >= end) return;
    this.time += real;
    const t = Math.min(1, Math.max(0, (this.time - WAIT) / this.long)), shown = t === 1 ? score : score * (1 - (1 - t) ** 3);
    this.score.set(shown);
    this.level.style.transform = `translateX(${-100 + 100 * Math.min(1, shown / Math.max(1, before))}%)`;
    if (!this.passed && before > 0 && shown > before) {
      this.passed = true;
      this.party.style.opacity = "1";
      if (!isCalm()) {
        const letters = [...this.party.querySelectorAll(".jelly-line > span")];
        letters.forEach((letter, i) => play(letter, spring((p) => ({ transform: `translateY(${70 * (1 - p)}%) scale(${p})` }), 1.8), { duration: 800, delay: 35 * i, fill: "backwards" }));
      }
    }
    if (t < 1) return;
    if (!isCalm()) play(this.score.root, thud(0.16), { duration: 520 });
    if (this.passed) this.onRecord();
    if (!this.line) return;
    this.photo.classList.add("shown");
    play(this.photo, spring((p) => ({ opacity: Math.min(1, 3 * p), transform: `scale(${0.6 + 0.4 * p}) rotate(${-14 + 10 * p}deg)` }), 1.3), { duration: 620 });
  }
}
