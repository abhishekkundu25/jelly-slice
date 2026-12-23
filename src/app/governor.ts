import type { Quality } from "../render";

/** Seconds per frame that still look smooth, and how long it must be missed before the picture gets simpler. */
const SMOOTH = 1 / 48;
const PATIENCE = 1.5;
/** The part of that for a quality that was too much before. */
const LESS_PATIENCE = 0.5;
/** Frames this many times as long as they may be skip a step. */
const FAR_OFF = 1.8;
/** Longer gaps are a hidden tab or a page that is loading, not slow drawing. */
const GAP = 0.25;
/** Seconds of smooth frames before a better picture gets another chance. Doubles whenever that was a mistake. */
const WAIT = 30;
/** Frames at the lowest quality that take this much of the time at the highest are not late because of drawing. */
const NO_HELP = 0.85;

/**
 * Watches the frame rate and picks the quality that the machine can keep up with. A better one is tried again now
 * and then, since what slowed the machine down may be over. When even the simplest picture is no faster, something
 * else is slow, like physics or a browser that saves power, and the best picture comes back.
 */
export class Governor<Q = Quality> {
  private average = 1 / 60;
  private late = 0;
  private lateFrames = 0;
  private smooth = 0;
  private settle = 2;
  private wait = WAIT;
  /** Seconds in which the quality is not lowered, because that did not help. */
  private hold = 0;
  /** Seconds per frame when the best quality was given up. */
  private atBest = Infinity;
  /** Whether the quality in use has been given up before. */
  private retry = false;
  quality: Q;

  /** `order` is from best looking to fastest, `patience` the seconds that it lets pass, and `begin` where it starts. */
  constructor(private readonly order = ["high", "medium", "low"] as unknown as readonly Q[], private readonly patience = PATIENCE, begin = 0) {
    this.quality = order[begin]!;
  }

  /** Returns true when `quality` has changed. `excused` is a frame that was late for a reason that will be gone soon. */
  watch(frame: number, excused = false): boolean {
    if (frame > GAP || excused) return false;
    if (this.settle > 0) {
      this.settle -= frame;
      return false;
    }
    this.average += (frame - this.average) * 0.05;
    this.hold -= frame;
    if (this.average > SMOOTH) {
      this.late += frame;
      this.lateFrames++;
      this.smooth = 0;
    } else {
      this.late = this.lateFrames = 0;
      this.smooth += frame;
    }
    const { order, patience } = this, at = order.indexOf(this.quality);
    if (this.late >= (this.retry ? LESS_PATIENCE : 1) * patience && this.hold <= 0) {
      const usual = this.late / this.lateFrames;
      if (at < order.length - 1) {
        if (at === 0) this.atBest = usual;
        if (this.retry) this.wait *= 2;
        return this.change(Math.min(order.length - 1, at + (usual > FAR_OFF * SMOOTH ? 2 : 1)), false);
      }
      if (usual > NO_HELP * this.atBest) {
        this.hold = this.wait;
        this.wait *= 2;
        return this.change(0, false);
      }
    }
    if (at > 0 && this.smooth >= this.wait) return this.change(at - 1, true);
    return false;
  }

  private change(to: number, retry: boolean): boolean {
    this.quality = this.order[to]!;
    this.retry = retry;
    this.late = this.lateFrames = this.smooth = 0;
    this.average = 1 / 60;
    this.settle = retry ? 0.25 : 1;
    return true;
  }
}
