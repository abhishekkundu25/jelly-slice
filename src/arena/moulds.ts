/** The shapes of the jellies. Making one takes too long while somebody plays. */
import type { BodyShape, MouldId } from "../core/types";
import { createFilled, createMould, rememberMould } from "../geometry/mould";

/** Edge of the cells of the lattice, and of the triangles of the surface. A jelly is small on the screen here. */
const CELL = 0.24, SPACING = 0.045;

/** A mould, solid and with a pocket for liquid. */
export interface Cast {
  readonly mould: MouldId;
  readonly shapes: readonly [BodyShape, BodyShape];
}

export const shapeOf = (mould: MouldId, filled: boolean): BodyShape => (filled ? createFilled : createMould)(mould, CELL, SPACING);
export const cast = (mould: MouldId): Cast => ({ mould, shapes: [shapeOf(mould, false), shapeOf(mould, true)] });

export function prepareMoulds(moulds: readonly MouldId[]): void {
  for (const mould of moulds) cast(mould);
}

/**
 * The same on another thread, one after the other. What has not come when it is needed is made here. `isReady` tells
 * which have come. The promise is kept when the first one is there, or none will come.
 */
export function orderMoulds(moulds: readonly MouldId[], isReady: Set<MouldId>): Promise<void> {
  return new Promise((done) => {
    const worker = new Worker(new URL("./moulds.worker.ts", import.meta.url), { type: "module" });
    worker.onerror = () => done();
    worker.onmessage = ({ data: { mould, shapes } }: MessageEvent<Cast>) => {
      for (const shape of shapes) rememberMould(mould, shape, CELL, SPACING);
      isReady.add(mould);
      done();
      if (isReady.size === moulds.length) worker.terminate();
    };
    worker.postMessage(moulds);
  });
}
