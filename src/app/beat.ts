import { SUBSTEP } from "../physics/index.ts";

/** Frames do not come after exactly equal times. Differences below this many substeps are not passed on to the jelly. */
const SLACK = 1;

/**
 * Turns the time between frames into whole substeps. As long as the frames keep their pace each one gets the same number,
 * which makes motion even and lets the next steps be worked out before their frames begin.
 */
export class Beat {
  /** Substeps that time has brought and the jelly has not had, or the other way round when below zero. */
  private owed = 0;
  private usual = 0;

  next(dt: number): number {
    this.owed += dt / SUBSTEP;
    if (Math.abs(this.owed - this.usual) > SLACK + 1e-6) this.usual = Math.max(0, Math.round(this.owed));
    this.owed -= this.usual;
    return this.usual;
  }
}
