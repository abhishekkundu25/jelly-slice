/** Where the game is between its first picture and the next round, without a page, a clock or jelly. */

/**
 * `lobby`: a jelly waits, and cutting it starts a round. `opening`: it was cut, and one may look at that for a moment.
 * `play`. `ending`: the last heart is gone, and the picture holds on what cost it. `card`: the score is counted, and the
 * blade is blunt, so that a hand that is still swinging does not sweep it away.
 */
export type Scene = "lobby" | "opening" | "play" | "ending" | "card";
export type Mode = "main" | "daily";

export interface Hooks {
  /** The first jelly was cut. */
  open(): void;
  /** The round starts now. */
  begin(mode: Mode): void;
  /** The last heart is gone. */
  hold(): void;
  /** The end of the round is shown. Returns in how many seconds its number stands still. */
  show(): number;
  /** The jelly for the next round comes. */
  gather(): void;
  /** From now on a new stroke can cut it. */
  arm(): void;
  /** Everything stands still, or goes on. It can be told to stand still again while it counts down. */
  halt(on: boolean): void;
  /** 3, 2, 1 and null. */
  count(left: number | null): void;
}

/** In real seconds. */
export const TIMES = {
  /** From the first cut to the start of the round. */
  opening: 0.4,
  /** For so long one looks at what cost the last heart. */
  hold: 0.7,
  /** From when the number stands still until a stroke can start the next round. The jelly for it comes so long before. */
  read: 0.35, rise: 0.45,
  /** A hand that swings on has to rest for so long, but nobody has to wait for that longer than `latest`. */
  rest: 0.3, latest: 1.5,
  /** Nobody is there when no blade was down for so long in a round. */
  away: 20,
  /** Between two numbers when it goes on after a pause. */
  beat: 0.4,
} as const;
const COUNT = 3;

export class Flow {
  scene: Scene = "lobby";
  /** Nothing moves: somebody paused, or it counts down to go on. */
  halted: "no" | "paused" | "counting" = "no";
  private mode: Mode = "main";
  private since = 0;
  /** Seconds after which the next jelly comes, once it is known, and those in which no blade was down. */
  private armed = 0;
  private gathered = false;
  private quiet = 0;

  constructor(private readonly hooks: Hooks) {}

  /** A jelly that waited was cut. */
  cut(mode: Mode): void {
    if (this.scene !== "lobby") return;
    this.mode = mode;
    this.enter("opening");
    this.hooks.open();
  }

  over(): void {
    if (this.scene !== "play") return;
    this.enter("ending");
    this.hooks.hold();
  }

  pause(): void {
    if (this.halted === "paused") return;
    const counted = this.halted === "counting";
    this.halted = "paused";
    if (counted) this.hooks.count(null);
    this.hooks.halt(true);
  }

  /** Counts down where somebody plays, and goes on at once elsewhere. */
  resume(): void {
    if (this.halted !== "paused") return;
    if (this.scene !== "play" && this.scene !== "opening") return this.go();
    this.halted = "counting";
    this.since = 0;
    this.hooks.count(COUNT);
  }

  /** Returns by how many seconds the world goes on. */
  step(real: number, isDown: boolean): number {
    if (this.halted === "paused") return 0;
    const before = this.since;
    this.since += real;
    this.quiet = isDown ? 0 : this.quiet + real;
    if (this.halted === "counting") {
      const left = (time: number) => COUNT - Math.floor(time / TIMES.beat);
      if (left(this.since) <= 0) {
        this.hooks.count(null);
        this.go();
      } else if (left(this.since) < left(before)) this.hooks.count(left(this.since));
      return 0;
    }
    if (this.scene === "play" && this.quiet >= TIMES.away) {
      // The first rounds help so much that they would never end by themselves.
      this.pause();
      return 0;
    }
    if (this.scene === "opening" && this.since >= TIMES.opening) {
      this.enter("play");
      this.quiet = 0;
      this.hooks.begin(this.mode);
    } else if (this.scene === "ending" && this.since >= TIMES.hold) {
      this.enter("card");
      this.gathered = false;
      this.armed = this.hooks.show() + TIMES.read;
    } else if (this.scene === "card") {
      if (!this.gathered && this.since >= this.armed - TIMES.rise) {
        this.gathered = true;
        this.hooks.gather();
      }
      if (this.since >= this.armed && (this.quiet >= TIMES.rest || this.since >= this.armed + TIMES.latest)) {
        this.enter("lobby");
        this.hooks.arm();
      }
    }
    return real;
  }

  private enter(scene: Scene): void {
    this.scene = scene;
    this.since = 0;
  }

  private go(): void {
    this.halted = "no";
    this.quiet = 0;
    this.hooks.halt(false);
  }
}
