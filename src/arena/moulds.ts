import type { BodyShape, MouldId } from "../core/types";
import { CORES, createFilled, createMould, rememberMould } from "../geometry";

/** Edge of the cells of the lattice, and of the triangles of the surface. A jelly is small on the screen here. */
const CELL = 0.24, SPACING = 0.06;

/** Whether there is a pocket for liquid in jellies of this mould. */
export const hasPocket = (mould: MouldId): boolean => CORES[mould].length > 0;

/** The shape of a jelly in the air. It is made only once, which takes up to 40 ms. */
export const shapeOf = (mould: MouldId, filled: boolean): BodyShape => (filled ? createFilled : createMould)(mould, CELL, SPACING);

export interface Made {
  readonly mould: MouldId;
  readonly shape: BodyShape;
}

/**
 * Has the shapes made on another thread while the page starts, in this order. Settles with the first one, which is shown at
 * once. The others are there long before a round has got to them, and whoever needs one sooner makes it.
 */
export async function prepareMoulds(moulds: readonly MouldId[]): Promise<void> {
  if (typeof Worker === "undefined") return;
  try {
    const worker = new Worker(new URL("./moulds.worker.ts", import.meta.url), { type: "module" });
    let left = moulds.length;
    await new Promise<void>((done) => {
      worker.onerror = () => done();
      worker.onmessage = ({ data: { mould, shape } }: MessageEvent<Made>) => {
        rememberMould(mould, shape, CELL, SPACING);
        done();
        if (--left === 0) worker.terminate();
      };
      worker.postMessage(moulds);
    });
  } catch {
    // Each is made when it is tossed.
  }
}
