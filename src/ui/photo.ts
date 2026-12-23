import type { GameEvent, Spot } from "../game/contract";

/** Fewer jellies in one stroke are nothing to keep. */
const LEAST = 3;
/** Real seconds after the last cut of a line. The halves have parted then, and the thread still shines. */
const WAIT = 0.09;
/** Of the picture that is kept, in pixels, and how much of the game it shows at least, in heights of the screen. */
const WIDE = 480, HIGH = 320, NEAR = 0.42;

/** The part of the picture around a line, as x, y, width and height, all of it inside. */
export function frameOf(spots: readonly Spot[], half: Spot, width: number, height: number): readonly [number, number, number, number] {
  const xs = spots.map(({ x }) => (width * (1 + x / half.x)) / 2), ys = spots.map(({ y }) => (height * (1 - y / half.y)) / 2);
  const [left, right, top, low] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], room = 0.22 * Math.min(width, height);
  const shape = WIDE / HIGH, least = Math.max(NEAR * height, low - top + 2 * room, (right - left + 2 * room) / shape);
  const high = Math.min(least, height, width / shape), wide = high * shape;
  const inside = (at: number, size: number, all: number) => Math.max(0, Math.min(all - size, at - size / 2));
  return [inside((left + right) / 2, wide, width), inside((top + low) / 2, high, height), wide, high];
}

/** Keeps a small picture of the longest line of a round. */
export class Photo {
  readonly picture = document.createElement("canvas");
  /** Jellies in the line that it shows, or 0. */
  count = 0;
  private readonly context: CanvasRenderingContext2D;
  private stroke = 0;
  private spots: Spot[] = [];
  private coming = 0;
  private wait = Infinity;

  constructor(private readonly game: HTMLCanvasElement, private readonly half: () => Spot) {
    Object.assign(this.picture, { width: WIDE, height: HIGH });
    this.context = this.picture.getContext("2d", { alpha: false })!;
    this.context.imageSmoothingQuality = "medium";
  }

  reset(): void {
    this.count = this.coming = 0;
    this.spots = [];
    this.wait = Infinity;
  }

  hear(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (event.kind === "cut") {
        if (event.stroke !== this.stroke) this.spots = [];
        this.stroke = event.stroke;
        this.spots.push(event.at);
      } else if (event.kind === "combo" && event.count >= LEAST && event.count > Math.max(this.count, this.coming)) {
        this.coming = event.count;
        this.wait = WAIT;
      }
    }
  }

  /** Call it right after the game was drawn, because its picture is gone when the frame is over. */
  look(real: number): void {
    if ((this.wait -= real) > 0) return;
    this.wait = Infinity;
    this.take();
    this.count = this.coming;
  }

  /** The first copy takes longest, so one is made before anybody plays. */
  take(): void {
    const { width, height } = this.game;
    this.context.drawImage(this.game, ...frameOf(this.spots.length ? this.spots : [{ x: 0, y: 0 }], this.half(), width, height), 0, 0, WIDE, HIGH);
  }
}
