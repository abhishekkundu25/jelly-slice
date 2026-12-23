/** Springs for everything that moves on the page. They are keyframes, so the browser goes on with them by itself. */

let calm = false;
/** With less motion things only fade. */
export const setCalm = (on: boolean): void => void (calm = on);
export const isCalm = (): boolean => calm;

const STEPS = 28;

/** From 0 to 1 like jelly: beyond it, back, and still. `swings` is how often it goes there and back. */
export const jellyAt = (t: number, swings: number): number => 1 - Math.exp(-5.5 * t) * (1 - t) * Math.cos(2 * Math.PI * swings * t);

/** Keyframes of a spring from one place to another. */
export function spring(at: (progress: number) => Keyframe, swings = 1.6): Keyframe[] {
  if (calm) return [at(1)];
  return Array.from({ length: STEPS + 1 }, (_, i) => at(jellyAt(i / STEPS, swings)));
}

/** Something that is hit: wider, narrower, and as it was. */
export const thud = (by: number, before = ""): Keyframe[] =>
  spring((p) => ({ transform: `${before} scale(${1 + by * (1 - p)}, ${1 + by * 0.8 * (1 - p)})` }), 2.2);

/** Two in one frame would add up to a jump, so the last one counts. */
export function play(element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions): Animation {
  const id = timing.id ?? "play";
  for (const old of element.getAnimations()) if (old.id === id) old.cancel();
  return element.animate(frames, { ...timing, id });
}
