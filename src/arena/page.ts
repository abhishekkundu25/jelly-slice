import type { GameEvent, Spot } from "../game/contract";
import type { MouldId } from "../core/types";
import { createSky, type Sky } from "../render";
import { JellyArena } from ".";
import { EYE } from "./feel";
import { Fingers } from "./fingers";
import { prepareMoulds } from "./moulds";
import { Show } from "../show";
import { SAMPLES } from "../show/trail";

export interface ArenaPage {
  readonly arena: JellyArena;
  readonly stage: Sky;
  /** Settles when there is something to be seen. Before that nothing is drawn. */
  readonly started: Promise<void>;
  /** Settles when nothing is left to prepare. One can play before that, but then a first toss or cut may stutter. */
  readonly ready: Promise<void>;
  /** Light and camera. It hears the arena by itself, but the caller has to tell it what the rules say. */
  readonly show: Show;
  /** With false the blade only leaves its light, also in the stroke at hand. With true the next stroke cuts again. */
  sharpen(on: boolean): void;
  /** While the world stands still the blade does so too, and what a finger goes over in the meantime is not cut later. */
  halt(on: boolean): void;
  /** The blade goes there. */
  stroke(phase: "start" | "move" | "end", at: Spot): void;
  /** Goes on by `real` seconds and draws. The last picture was `gap` seconds ago. Returns what happened. */
  frame(real: number, gap?: number): readonly GameEvent[];
}

/** Puts an arena on a canvas and lets every pointer be a blade. The caller has the clock. */
export function openArena(canvas: HTMLCanvasElement, moulds: readonly MouldId[], isPlain = false): ArenaPage {
  const stage = createSky(canvas, EYE, SAMPLES, isPlain), { camera } = stage;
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
  const started = stage.start(), rehearsed = started.then(() => arena.rehearse(() => stage.render(0)));

  let sharp = true, cuts = false, halted = false;
  /** Where a finger holds the blade. */
  let held: Spot | null = null;
  const sharpen = (on: boolean): void => {
    sharp = on;
    if (on || !cuts) return;
    cuts = false;
    arena.stroke("end", arena.blade.at);
  };
  const stroke = (phase: "start" | "move" | "end", at: Spot): void => {
    held = phase === "end" ? null : at;
    if (!halted) go(phase, at);
  };
  const halt = (on: boolean): void => {
    if (held && on !== halted) {
      halted = false;
      go(on ? "end" : "start", held);
    }
    halted = on;
  };
  const go = (phase: "start" | "move" | "end", at: Spot): void => {
    if (phase === "start") cuts = sharp;
    if (cuts) arena.stroke(phase, at);
    show.stroke(phase, at);
  };
  const fingers = new Fingers((phase, { x, y }) => stroke(phase, { x: ((2 * x) / innerWidth - 1) * arena.half.x, y: (1 - (2 * y) / innerHeight) * arena.half.y }));
  canvas.addEventListener("pointerdown", (event) => {
    fingers.down(event);
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      // It is up again already.
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    // A mouse whose button went up where nobody could see it.
    if (event.pointerType === "mouse" && event.buttons === 0) return fingers.forget(event.pointerId);
    // Safari has them only since 2024, and no browser has them on a page without https.
    const steps = event.getCoalescedEvents?.() ?? [];
    fingers.move(event, steps.length ? steps : [event]);
  });
  canvas.addEventListener("pointerup", (event) => fingers.up(event));
  // Some browsers say that it was at 0, 0 then.
  canvas.addEventListener("pointercancel", ({ pointerId }) => fingers.forget(pointerId));
  // Whatever is lifted while the page is away is never told.
  for (const type of ["blur", "pagehide"]) addEventListener(type, () => fingers.forgetAll());
  document.addEventListener("visibilitychange", () => document.hidden && fingers.forgetAll());
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  return {
    arena, stage, show, stroke, sharpen, halt,
    started, ready: Promise.all([made, rehearsed]).then(() => {}),
    frame(real, gap) {
      const events = arena.step(real);
      show.hear(events, real, arena.time);
      stage.render(real, gap);
      return events;
    },
  };
}
