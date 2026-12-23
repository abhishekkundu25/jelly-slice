/** What the toy that the engine comes from draws itself on. Only tests play with it, on a stage that shows nothing. */
import type * as THREE from "three";
import type { BodyShape, DeformedSurface, Vec3 } from "../core/types";
import type { Liquids } from "../liquid";
import type { Flavour, Look } from "../render";

export type Quality = "high" | "medium" | "low";

export type ToolVisual =
  | { type: "none" }
  | { type: "hammer"; position: Vec3; swing: number }
  | { type: "spatula"; position: Vec3; yaw: number };

export interface HoleVisual {
  center: Vec3;
  /** Radius of the black disc. 0.3 when fully open, less while it opens and closes. */
  radius: number;
  /** 0 to 1, how much it is swallowing right now. The disc of hot matter flares. */
  feeding: number;
}

export interface GrinderVisual {
  /** Middle of its foot, see GRINDER in core. */
  position: Vec3;
  /** Angle of the rollers in radians. */
  turn: number;
  /** 0 to 1, how hard it is working. It shakes. */
  load: number;
  /** 0 = gone, 1 = in place. */
  presence: number;
}

export interface StoneVisual {
  position: Vec3;
  /** Angle of the rings in radians. Goes backwards while time does. */
  turn: number;
  /** 0 = asleep, 1 = time runs backwards at full power. */
  power: number;
}

export interface Stage {
  readonly camera: THREE.PerspectiveCamera;
  /** Call it once before the first picture, or that stalls. The browser compiles shaders from `createStage` on, so the later the shorter. */
  warmUp(): void;
  resize(width: number, height: number, pixelRatio: number): void;
  addBody(id: number, shape: BodyShape, surface: DeformedSurface, look: Look): void;
  /** surface buffers changed; upload them */
  updateBody(id: number): void;
  removeBody(id: number): void;
  setTool(tool: ToolVisual): void;
  setHole(hole: HoleVisual | null): void;
  setGrinder(grinder: GrinderVisual | null): void;
  setStone(stone: StoneVisual | null): void;
  /** Takes effect at once. */
  setQuality(quality: Quality): void;
  /** small jelly crumbs and juice drops, purely visual */
  splash(point: Vec3, direction: Vec3, amount: number, flavour: Flavour): void;
  /** what is in jelly, on its way down and on the table; it can change until the next picture */
  setLiquids(liquids: Liquids): void;
  /** clears wet marks and crumbs */
  clearDebris(): void;
  /** Crumbs and drops fly back the way they came, and wet marks dry. Negative seconds run forwards again. */
  rewindDebris(seconds: number): void;
  render(dt: number): void;
  dispose(): void;
}
