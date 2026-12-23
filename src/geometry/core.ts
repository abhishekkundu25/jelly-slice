import type { MouldId } from "../core/types.ts";
import type { Field } from "./polygonise.ts";

/** An ellipsoid, or with `major` a ring of that radius around the vertical. The pocket of liquid is a few of them, melted together. */
export interface Blob {
  readonly at: readonly [number, number, number];
  readonly radii: readonly [number, number, number];
  readonly major?: number;
}

/** No pocket has more. The same number is in render/shaders/core.glsl. */
export const MOST_BLOBS = 3;
/** How wide the blobs melt together. The same number is in render/shaders/core.glsl. */
const MELT = 0.1;

const blob = (x: number, y: number, z: number, rx: number, ry: number, rz: number): Blob => ({ at: [x, y, z], radii: [rx, ry, rz] });

/** The pocket of liquid in each mould, inside a wall that is thick enough to hold it. */
export const CORES: Record<MouldId, readonly Blob[]> = {
  pudding: [blob(0, 0.39, 0, 0.62, 0.22, 0.62), blob(0, 0.6, 0, 0.45, 0.26, 0.45)],
  cube: [blob(0, 0.7, 0, 0.55, 0.55, 0.55)],
  ring: [{ at: [0, 0.42, 0], radii: [0.17, 0.22, 0.17], major: 0.62 }],
  heart: [blob(-0.34, 0.48, -0.2, 0.33, 0.28, 0.33), blob(0.34, 0.48, -0.2, 0.33, 0.28, 0.33), blob(0, 0.48, 0.14, 0.4, 0.28, 0.4)],
  star: [blob(0, 0.48, 0, 0.46, 0.3, 0.46)],
  dome: [blob(0, 0.45, 0, 0.72, 0.28, 0.72), blob(0, 0.55, 0, 0.5, 0.31, 0.5)],
  bear: [blob(0, 0.47, -0.04, 0.42, 0.29, 0.34), blob(0, 0.97, 0, 0.32, 0.22, 0.26)],
  bunny: [blob(0, 0.43, -0.1, 0.36, 0.26, 0.33), blob(0, 0.91, 0.04, 0.25, 0.18, 0.21)],
  duck: [blob(-0.27, 0.41, -0.15, 0.36, 0.23, 0.34), blob(0.06, 0.42, 0.09, 0.36, 0.24, 0.34), blob(0.23, 1.04, 0.22, 0.22, 0.2, 0.22)],
  wedge: [blob(-0.05, 0.34, 0.13, 0.5, 0.18, 0.5)],
  wheel: [blob(0, 0.29, 0, 0.72, 0.15, 0.72)],
  // Nothing is in these.
  burr: [],
  planet: [],
  medusa: [],
  avocado: [],
  roll: [],
  cat: [],
  cake: [],
  egg: [blob(0, 0.72, 0, 0.45, 0.45, 0.45)],
  octopus: [blob(0, 0.93, -0.03, 0.38, 0.32, 0.34), blob(0, 0.55, 0, 0.27, 0.24, 0.27)],
};

/** About the distance to the wall of the pocket, negative in the liquid. The same as `coreAt` in render/shaders/core.glsl. */
export function coreField(blobs: readonly Blob[]): Field {
  return (x, y, z) => {
    let d = Infinity;
    for (const { at, radii, major = 0 } of blobs) {
      let dx = x - at[0], dz = z - at[2];
      const dy = (y - at[1]) / radii[1];
      if (major > 0) [dx, dz] = [Math.hypot(dx, dz) - major, 0];
      dx /= radii[0];
      dz /= radii[2];
      const k0 = Math.sqrt(dx * dx + dy * dy + dz * dz + 1e-6);
      const k1 = Math.sqrt((dx / radii[0]) ** 2 + (dy / radii[1]) ** 2 + (dz / radii[2]) ** 2 + 1e-6);
      const one = (k0 * (k0 - 1)) / k1;
      const h = Math.max(MELT - Math.abs(d - one), 0) / MELT;
      d = d === Infinity ? one : Math.min(d, one) - (h * h * MELT) / 4;
    }
    return d;
  };
}
