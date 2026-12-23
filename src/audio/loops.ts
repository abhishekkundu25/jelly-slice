import type { Random } from "./dsp.ts";
import { RATE } from "./larder.ts";
import { growlLoop, motorLoop, rumbleLoop, shimmerLoop, sliceLoop, squishLoop, wobbleLoop, type Samples } from "./sounds.ts";

/** Sounds that never end, for what goes on. */
export interface Loops {
  squish: Samples;
  slice: Samples;
  wobble: Samples;
  shimmer: Samples;
  rumble: Samples;
  growl: Samples;
  motor: Samples;
}

/** Takes tens of milliseconds. */
export const renderLoops = (random: Random = Math.random): Loops => ({
  squish: squishLoop(RATE, random),
  slice: sliceLoop(RATE, random),
  wobble: wobbleLoop(RATE, random),
  shimmer: shimmerLoop(RATE, random),
  rumble: rumbleLoop(RATE, random),
  growl: growlLoop(RATE, random),
  motor: motorLoop(RATE, random),
});
