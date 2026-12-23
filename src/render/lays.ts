import type { MouldId } from "../core/types";
import { MOULD_FIELDS, ROLL } from "../geometry/fields";

type Place = [x: number, y: number, z: number];

/**
 * How the bands of a pattern lie in a jelly. The shader only knows flat bands along y, which may also wind around it. So
 * here each vertex of the jelly at rest gets the place that its colour has there, once, when a piece is made. Between two
 * vertices the shader goes straight. x and z have to stay about where they are, because it also tells by the distances of
 * these places whether a ray has gone through one and the same jelly.
 *
 * What is outside is not what is inside: `isSkin` is where nothing has been cut.
 */
export type Lay = (x: number, y: number, z: number, isSkin: boolean, mould: MouldId, out: Place) => void;

/** In a round, which is 1 high. */
const BANDS = 8;
/** `Math.hypot` takes several times as long, and this runs for every vertex of every new piece. */
const far = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);
const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
/** The place of a band and a part of it, where 0.5 is its middle. */
const band = (at: number) => at / BANDS;

/** Shells that follow the shape of the mould, whatever that is: one band ends at each of these depths. */
export const shells = (...depths: readonly number[]): Lay => (x, y, z, isSkin, mould, out) => {
  const deep = isSkin ? 0 : -MOULD_FIELDS[mould].field(x, y, z);
  let i = 0;
  while (i < depths.length && deep > depths[i]!) i++;
  const from = i ? depths[i - 1]! : -depths[0]!, to = depths[i] ?? from + 0.3;
  out[0] = x, out[1] = band(i + Math.min(1, (deep - from) / (to - from))), out[2] = z;
};

/** Rolled up around x. The shader winds it. */
export const rolled: Lay = (_, y, z, __, ___, out) => {
  const up = y - ROLL.radius;
  out[0] = up, out[1] = far(up, z), out[2] = z;
};

/** Skin, flesh that gets paler, and a stone. */
export const stoned: Lay = (x, y, z, isSkin, mould, out) => {
  const stone = 0.31 - far(x, y - 0.66, z), deep = isSkin ? 0 : -MOULD_FIELDS[mould].field(x, y, z);
  const at = stone > -0.03 ? 5 + clamp(stone * 14, -0.5, 1.5) : deep < 0.07 ? 0.5 + deep / 0.14 : 1 + clamp((deep - 0.07) / 0.09, 0, 3.4);
  out[0] = x, out[1] = band(at), out[2] = z;
};

/** Straight up as they are, but bent into a windmill: the shader winds the bands around the middle, and they lag behind on the way out. */
export const windmill: Lay = (x, _, z, __, ___, out) => {
  out[0] = x, out[1] = far(x, z), out[2] = z;
};
