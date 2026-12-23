/** Where the game is between its first picture and the next round, without a page, a clock or jelly. */

/**
 * `lobby`: a jelly waits, and cutting it starts a round. `opening`: it was cut, and one may look at that for a moment.
 * `play`. `ending`: the last heart is gone, and the jelly for the next round is on its way.
 */
export type Scene = "lobby" | "opening" | "play" | "ending";
export type Mode = "main" | "daily";

export interface Hooks {
  /** The first jelly was cut. */
  open(): void;
  /** The round starts now. */
  begin(mode: Mode): void;
  /** The world gets its speed back after the last heart. */
  recover(): void;
  /** The jelly for the next round may come. */
  gather(): void;
  /** Everything stands still, or goes on. It can be told to stand still again while it counts down. */
  halt(on: boolean): void;
  /** 3, 2, 1 and null. */
  count(left: number | null): void;
}

/** In real seconds. */
export const TIMES = {
  /** From the first cut to the start of the round. */
  opening: 0.4,
  /** From the end of a round until the world has its speed back. */
  slow: 0.45,
  /** Until the next jelly comes. A blade that is still down gets a little longer, or it would cut that by mistake. */
  gather: 0.5, latest: 1.1,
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
  private recovered = false;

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
    this.recovered = false;
    this.enter("ending");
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
    if (this.scene === "lobby" || this.scene === "ending") return this.go();
    this.halted = "counting";
    this.since = 0;
    this.hooks.count(COUNT);
  }

  /** Returns by how many seconds the world goes on. */
  step(real: number, isDown: boolean): number {
    if (this.halted === "paused") return 0;
    const before = this.since;
    this.since += real;
    if (this.halted === "counting") {
      const left = (time: number) => COUNT - Math.floor(time / TIMES.beat);
      if (left(this.since) <= 0) {
        this.hooks.count(null);
        this.go();
      } else if (left(this.since) < left(before)) this.hooks.count(left(this.since));
      return 0;
    }
    if (this.scene === "opening" && this.since >= TIMES.opening) {
      this.enter("play");
      this.hooks.begin(this.mode);
    } else if (this.scene === "ending") {
      if (!this.recovered && this.since >= TIMES.slow) {
        this.recovered = true;
        this.hooks.recover();
      }
      if (this.since >= (isDown ? TIMES.latest : TIMES.gather)) {
        this.enter("lobby");
        this.hooks.gather();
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
    this.hooks.halt(false);
  }
}
