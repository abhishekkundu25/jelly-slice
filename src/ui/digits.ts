import { add } from "./dom";
import { digitStrip, TINTS } from "./jelly";

const PLACES = 7;
/** A number at the side of the picture gets no longer than so many digits. */
const ROOM = 4.5;
const strips = new Map<string, string>();
const stripOf = (look: "plain" | "jelly"): string => {
  if (!strips.has(look)) strips.set(look, digitStrip(look === "jelly" ? TINTS.berry : null));
  return strips.get(look)!;
};

/** Where the strip of a place stands, in digits. It only leaves a digit while the place to its right goes from 9 to 0. */
export function standOf(value: number, place: number): number {
  return (Math.floor(value / 10 ** place) % 10) + (place === 0 ? value % 1 : Math.max(0, (value % 10 ** place) - (10 ** place - 1)));
}

export const lengthOf = (value: number): number => Math.min(PLACES, String(Math.max(0, Math.floor(value + 1e-9))).length);

/** A number made of strips that only ever move, so that nothing has to be laid out or painted while one plays. */
export class Digits {
  readonly root: HTMLElement;
  private readonly row: HTMLElement;
  private readonly cells: HTMLElement[] = [];
  private readonly stands: number[] = [];
  private length = 0;

  constructor(parent: Element, name: string, look: "plain" | "jelly", private readonly align: "left" | "centre") {
    this.root = add(parent, `digits ${name}`);
    this.row = add(this.root, "row");
    this.root.style.setProperty("--places", String(PLACES));
    for (let i = 0; i < PLACES; i++) {
      const cell = add(this.row, "cell"), strip = add(cell, "strip");
      cell.style.left = `${(100 * i) / PLACES}%`;
      strip.style.backgroundImage = stripOf(look);
      this.cells.unshift(cell);
      this.stands.unshift(-1);
    }
    this.set(0);
  }

  /** The strips roll while the value is between two whole numbers. */
  set(value: number): void {
    const length = lengthOf(value);
    if (length !== this.length) {
      this.length = length;
      const empty = (PLACES - length) / PLACES, isLeft = this.align === "left";
      this.row.style.transform = `scale(${isLeft ? Math.min(1, ROOM / length) : 1}) translateX(${(isLeft ? -100 : -50) * empty}%)`;
      this.cells.forEach((cell, place) => (cell.style.opacity = place < length ? "1" : "0"));
    }
    this.cells.forEach((cell, place) => {
      const stand = place < length ? standOf(value, place) : 0;
      if (Math.abs(stand - this.stands[place]!) < 1e-4) return;
      this.stands[place] = stand;
      (cell.firstElementChild as HTMLElement).style.transform = `translateY(${(-100 * stand) / 11}%)`;
    });
  }
}
