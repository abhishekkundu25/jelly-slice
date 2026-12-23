import type { GameEvent, Spot } from "../game/contract";
import type { MouldId } from "../core/types";
import { createStage, type Stage } from "../render";
import { JellyArena } from ".";
import { EYE } from "./feel";
import { prepareMoulds } from "./moulds";

export interface ArenaPage {
  readonly arena: JellyArena;
  readonly stage: Stage;
  /** Settles when nothing is left to prepare. One can play before that, but then a first toss or cut may stutter. */
  readonly ready: Promise<void>;
  /** Goes on by `real` seconds and draws. Returns what happened. */
  frame(real: number): readonly GameEvent[];
}

/** Puts an arena on a canvas and lets every pointer be a blade. The caller has the clock. */
export function openArena(canvas: HTMLCanvasElement, moulds: readonly MouldId[]): ArenaPage {
  const stage = createStage(canvas, { sky: true }), { camera } = stage;
  camera.position.set(0, 0, EYE);
  camera.lookAt(0, 0, 0);
  const arena = new JellyArena(stage);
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

  const spotOf = ({ clientX, clientY }: MouseEvent): Spot => ({ x: ((2 * clientX) / innerWidth - 1) * arena.half.x, y: (1 - (2 * clientY) / innerHeight) * arena.half.y });
  let holding: number | null = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (holding !== null) return;
    holding = event.pointerId;
    canvas.setPointerCapture(event.pointerId);
    arena.stroke("start", spotOf(event));
  });
  canvas.addEventListener("pointermove", (event) => {
    if (holding !== event.pointerId) return;
    // Safari has them only since 2024, and no browser has them on a page without https.
    const steps = event.getCoalescedEvents?.() ?? [];
    for (const step of steps.length ? steps : [event]) arena.stroke("move", spotOf(step));
  });
  const release = (event: PointerEvent): void => {
    if (holding !== event.pointerId) return;
    holding = null;
    arena.stroke("end", spotOf(event));
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  return {
    arena, stage,
    ready: Promise.all([made, rehearsed]).then(() => {}),
    frame(real) {
      const events = arena.step(real);
      stage.render(real);
      return events;
    },
  };
}
