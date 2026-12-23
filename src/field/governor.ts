import { MOST_JELLIES } from "./layout.ts";
import type { Scene } from "./scene.ts";

/** Milliseconds of GPU time per frame that are planned, of the 16.7 there are. */
const BUDGET = 14.2;
const TRIALS = [256, 768] as const;
/** Frames until all have landed and bounce, which is the most work. */
const FALL = 16;
/** Below this rate for this many seconds the field gets smaller. */
const SMOOTH = 56, PATIENCE = 1.2;
const LESS = 0.92;

/** Milliseconds until the GPU has done some work, once it is no longer dozing. */
async function timeOf(device: GPUDevice, repeats: number, encode: (encoder: GPUCommandEncoder) => void): Promise<number> {
  const run = async (count: number) => {
    const begin = performance.now();
    for (let i = 0; i < count; i++) {
      const encoder = device.createCommandEncoder();
      encode(encoder);
      device.queue.submit([encoder.finish()]);
    }
    await device.queue.onSubmittedWorkDone();
    return (performance.now() - begin) / count;
  };
  await run(repeats);
  return run(repeats);
}

/**
 * How many jellies this machine can move and draw 60 times per second when all of them are awake. Leaves the
 * field empty.
 */
export async function measure(device: GPUDevice, scene: Scene, target: GPUTexture): Promise<number> {
  const [low, high] = TRIALS;
  const times: number[] = [];
  for (const count of TRIALS) {
    scene.wanted = count;
    for (let fall = 0; fall < FALL; fall += +(scene.shown === count)) {
      const encoder = device.createCommandEncoder();
      scene.step(encoder);
      device.queue.submit([encoder.finish()]);
    }
    times.push(await timeOf(device, 6, (encoder) => {
      scene.step(encoder);
      scene.draw(encoder, target);
    }));
    scene.dropAll();
  }
  const each = (times[1] - times[0]) / (high - low);
  return Math.max(64, Math.min(MOST_JELLIES, Math.floor(low + (BUDGET - times[0]) / each)));
}

/** Watches the frame rate and says by how much to shrink the field when it stays low. */
export function createWatch() {
  let rate = 60, late = 0;
  return {
    get rate() {
      return rate;
    },
    /** To be called for each frame with the time since the last one. */
    frame(seconds: number): number {
      // Longer gaps are a hidden tab, not slow drawing.
      if (seconds > 0.25) return 1;
      rate += (1 / seconds - rate) * 0.04;
      late = rate < SMOOTH ? late + seconds : 0;
      if (late < PATIENCE) return 1;
      late = -PATIENCE;
      return LESS;
    },
  };
}
