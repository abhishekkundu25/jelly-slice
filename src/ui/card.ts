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
const WAIT = 0.12, COUNTS = [0.45, 1] as const;
/** The part of the record from which one wants to know how much was missing. */
const CLOSE = 0.7;

const number = (value: number): string => Math.round(value).toLocaleString("en").replaceAll(",", "\u2009");

/** The one thing about a round that is most worth telling. */
export function highlight({ tally, broken, best }: Pick<Result, "tally" | "broken" | "best">): { readonly text: string; readonly isBest: boolean } {
  const all = [
    { name: "line", least: 3, text: `${tally.line} in one stroke` },
    { name: "sky", least: 8, text: `${tally.sky} cuts while weightless` },
    { name: "clean", least: 4, text: `${tally.clean} clean cuts in a row` },
  ] as const;
  const worth = all
    .filter(({ name, least }) => tally[name] >= least)
    .map((one) => ({ ...one, isBest: broken.includes(one.name), share: tally[one.name] / Math.max(1, best[one.name]) }))
    .sort((a, b) => Number(b.isBest) - Number(a.isBest) || b.share - a.share)[0];
  return worth ?? { text: tally.cut === 0 ? "" : tally.cut === 1 ? "1 jelly cut" : `${tally.cut} jellies cut`, isBest: false };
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
  private result: Result | null = null;
  private time = 0;
  private long = 1;
  private passed = false;

  /** `onRecord` is when the counted score goes past the old record. */
  constructor(parent: Element, private readonly onRecord: () => void) {
    this.root = add(parent, "card");
    this.party = add(this.root, "party");
    this.party.append(jellyLine("new best", TINTS.grape));
    this.score = new Digits(this.root, "total", "jelly", "centre");
    this.bar = add(this.root, "bar");
    this.level = add(this.bar, "level");
    this.note = add(this.root, "note", "p");
    this.told = add(this.root, "told", "p");
  }

  show(result: Result): void {
    const { tally, before, isDaily } = result, best = highlight(result);
    Object.assign(this, { result, time: 0, passed: false, long: COUNTS[0] + (COUNTS[1] - COUNTS[0]) * Math.min(1, tally.score / 3000) });
    this.score.set(0);
    this.party.style.opacity = "0";
    this.level.style.transform = "translateX(-100%)";
    this.note.textContent = verdict(tally.score, before, isDaily);
    this.bar.hidden = before <= 0;
    this.told.textContent = best.text;
    this.told.classList.toggle("best", best.isBest && before > 0);
    this.root.classList.add("shown");
    play(this.root, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    play(this.score.root, spring((p) => ({ transform: `translateY(${-40 * (1 - p)}px) scale(${0.7 + 0.3 * p})` })), { duration: 600 });
    for (const text of [this.note, this.told]) play(text, [{ opacity: 0 }, { opacity: 0, offset: 0.8 }, { opacity: 1 }], { duration: 1000 * (WAIT + this.long) + 160 });
  }

  hide(): void {
    if (!this.result) return;
    this.result = null;
    this.root.classList.remove("shown");
    play(this.root, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 });
  }

  /** Counts up, fast at first and slower and slower. */
  frame(real: number): void {
    if (!this.result) return;
    const { tally: { score }, before } = this.result, end = WAIT + this.long;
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
      this.onRecord();
    }
    if (t === 1 && !isCalm()) play(this.score.root, thud(0.16), { duration: 520 });
  }
}
