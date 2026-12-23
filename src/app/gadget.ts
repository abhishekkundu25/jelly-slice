import type { ToolCollider } from "../core/types";
import type { Stage } from "../render";
import type { Pointer } from "./tool";

/** Something exotic that stays in the scene while it is on, whichever tool is in use. */
export interface Gadget {
  /** Set by the user. A gadget may take a moment to appear and to go. */
  on: boolean;
  /** Something of it is still in the scene. */
  readonly present: boolean;
  /** Returns true when the pointer took hold of the gadget itself, to move it. */
  press(at: Pointer): boolean;
  drag(at: Pointer): void;
  lift(): void;
  /**
   * Called every frame before physics, with jelly time and real time. While time runs backwards `dt` is
   * 0 and the gadget must leave the jelly alone.
   */
  update(dt: number, real: number): void;
  /** Called every frame after physics. The moment to say which cuts the next `update` may make. */
  expect?(): void;
  readonly colliders: readonly ToolCollider[];
  /** Hands the renderer what to draw. Called every frame. */
  show(stage: Stage): void;
}
