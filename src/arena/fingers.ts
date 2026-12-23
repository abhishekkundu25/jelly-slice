import type { Spot } from "../game/contract";

/** A finger that has gone no farther than this in so many milliseconds only rests there. */
const RESTS = { pixels: 12, after: 80 } as const;

/** One that is down, in pixels of the page. */
interface Finger {
  readonly type: string;
  at: Spot;
  /** Where it was when it last went somewhere, and when that was. */
  from: Spot;
  since: number;
}

/** What `PointerEvent` has of this. */
export interface Touch {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;
  readonly clientX: number;
  readonly clientY: number;
  readonly timeStamp: number;
}

/**
 * There is one blade, and it follows one finger to its end. Another one gets it when that is lifted or only rests, such as
 * the thumb of the hand that holds the phone. So nothing that lies on the screen can keep somebody from cutting.
 */
export class Fingers {
  private readonly all = new Map<number, Finger>();
  private holder: number | null = null;

  constructor(private readonly stroke: (phase: "start" | "move" | "end", at: Spot) => void) {}

  down(touch: Touch): void {
    const { pointerId: id, pointerType: type, isPrimary, timeStamp: since } = touch, at = spotOf(touch);
    // The first of its kind, so one that is still known here was lifted, and nobody has told.
    if (isPrimary) for (const [old, finger] of [...this.all]) if (finger.type === type) this.forget(old);
    this.all.set(id, { type, at, from: at, since });
    if (this.holder === null) this.take(id);
  }

  /** `steps` is the way since the last time, with where it is now at the end. */
  move(touch: Touch, steps: readonly { readonly clientX: number; readonly clientY: number }[]): void {
    const finger = this.all.get(touch.pointerId);
    if (!finger) return;
    finger.at = spotOf(touch);
    const goes = Math.hypot(finger.at.x - finger.from.x, finger.at.y - finger.from.y) > RESTS.pixels;
    if (this.holder === touch.pointerId) for (const step of steps) this.stroke("move", spotOf(step));
    else if (goes && this.isFree(touch.timeStamp)) this.take(touch.pointerId);
    if (goes) (finger.from = finger.at), (finger.since = touch.timeStamp);
  }

  up(touch: Touch): void {
    const finger = this.all.get(touch.pointerId);
    if (finger) finger.at = spotOf(touch);
    this.forget(touch.pointerId);
  }

  /** It is gone, and where the event says it was means nothing. The blade ends where it was last. */
  forget(id: number): void {
    const finger = this.all.get(id);
    this.all.delete(id);
    if (this.holder !== id || !finger) return;
    this.holder = null;
    this.stroke("end", finger.at);
  }

  forgetAll(): void {
    for (const id of [...this.all.keys()]) this.forget(id);
  }

  private isFree(now: number): boolean {
    const finger = this.holder === null ? undefined : this.all.get(this.holder);
    return !finger || now - finger.since > RESTS.after;
  }

  private take(id: number): void {
    const before = this.holder === null ? undefined : this.all.get(this.holder);
    if (before) this.stroke("end", before.at);
    this.holder = id;
    // From where it set off, so that nothing on the way there is missed.
    const { from, at } = this.all.get(id)!;
    this.stroke("start", from);
    if (from !== at) this.stroke("move", at);
  }
}

const spotOf = ({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }): Spot => ({ x: clientX, y: clientY });
