import type { GameEvent, Spot } from "../game/contract";
import type { MouldId } from "../core/types";
import { createSky, type Sky } from "../render";
import { JellyArena } from ".";
import { EYE } from "./feel";
import { prepareMoulds } from "./moulds";
import { Show } from "../show";
import { SAMPLES } from "../show/trail";

export interface ArenaPage {
  readonly arena: JellyArena;
  readonly stage: Sky;
  /** Settles when nothing is left to prepare. One can play before that, but then a first toss or cut may stutter. */
  readonly ready: Promise<void>;
  /** Light and camera. It hears the arena by itself, but the caller has to tell it what the rules say. */
  readonly show: Show;
  /** With false the blade only leaves its light, also in the stroke at hand. With true the next stroke cuts again. */
  sharpen(on: boolean): void;
  /** The blade goes there. */
  stroke(phase: "start" | "move" | "end", at: Spot): void;
  /** Goes on by `real` seconds and draws. Returns what happened. */
  frame(real: number): readonly GameEvent[];
}

/** Puts an arena on a canvas and lets every pointer be a blade. The caller has the clock. */
export function openArena(canvas: HTMLCanvasElement, moulds: readonly MouldId[]): ArenaPage {
  const stage = createSky(canvas, EYE, SAMPLES), { camera } = stage;
  const arena = new JellyArena(stage), show = new Show(stage);
  show.still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const made = prepareMoulds(moulds);

  const fit = (): void => {
    stage.resize(innerWidth, innerHeight, devicePixelRatio);
    const y = EYE * Math.tan((camera.fov * Math.PI) / 360);
    arena.resize({ x: y * camera.aspect, y });
  };
  addEventListener("resize", fit);
  fit();
  stage.warmUp();
  const rehearsed = arena.rehearse(() => stage.render(0));

  let sharp = true, cuts = false;
  const sharpen = (on: boolean): void => {
    sharp = on;
    if (on || !cuts) return;
    cuts = false;
    arena.stroke("end", arena.blade.at);
  };
  const stroke = (phase: "start" | "move" | "end", at: Spot): void => {
    if (phase === "start") cuts = sharp;
    if (cuts) arena.stroke(phase, at);
    show.stroke(phase, at);
  };
  const spotOf = ({ clientX, clientY }: MouseEvent): Spot => ({ x: ((2 * clientX) / innerWidth - 1) * arena.half.x, y: (1 - (2 * clientY) / innerHeight) * arena.half.y });
  let holding: number | null = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (holding !== null) return;
    holding = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    stroke("start", spotOf(event));
  });
  canvas.addEventListener("pointermove", (event) => {
    if (holding !== event.pointerId) return;
    // Safari has them only since 2024, and no browser has them on a page without https.
    const steps = event.getCoalescedEvents?.() ?? [];
    for (const step of steps.length ? steps : [event]) stroke("move", spotOf(step));
  });
  const release = (event: PointerEvent): void => {
    if (holding !== event.pointerId) return;
    holding = null;
    stroke("end", spotOf(event));
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  return {
    arena, stage, show, stroke, sharpen,
    ready: Promise.all([made, rehearsed]).then(() => {}),
    frame(real) {
      const events = arena.step(real);
      show.hear(events, real, arena.time);
      stage.render(real);
      return events;
    },
  };
}
