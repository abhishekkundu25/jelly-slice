import type { MouldId } from "../core/types";
import { CAKE, MEDUSA, MOULD_FIELDS, PLANET, ROLL } from "../geometry/fields";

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

/** The face of a cat across x: fur in the middle of the bands, on one side of it what is dark and on the other what is pale. */
export const face: Lay = (x, y, z, _, __, out) => {
  const aside = Math.abs(z), sharp = 12;
  const eye = far((aside - 0.3) * 1.15, y - 0.7) - 0.11, nose = Math.max(aside * 1.1 + (0.5 - y) * 0.6 - 0.07, y - 0.55);
  const mouth = Math.max(Math.abs(far(aside - 0.13, y - 0.42) - 0.13) - 0.035, y - 0.43), dark = Math.min(eye, nose, mouth);
  const pale = Math.min(far((aside - 0.53) / 1.2, y - 0.47) - 0.1, far(aside - 0.51, y - 1.09) - 0.11);
  out[0] = x, out[1] = band(dark < pale ? 6 - clamp(sharp * dark, -1, 1) : 4 + clamp(sharp * pale, -1, 1)), out[2] = z;
};

/** Stripes on a planet, what is under its crust, and its ring. */
export const globe: Lay = (x, y, z, isSkin, _, out) => {
  const up = y - PLANET.middle, wide = far(x, z), deep = PLANET.radius - far(wide, up);
  const stripes = 2 + clamp(1.6 * Math.sin(8.5 * up + 0.4 * Math.sin(2 * Math.atan2(z, x))), -0.7, 0.7);
  const outer = clamp((wide - PLANET.radius - 0.03) / 0.07, 0, 1), under = clamp((deep - 0.04) / 0.1, 0, 5);
  const at = outer > 0 ? stripes + (0.5 - stripes) * outer : isSkin || under <= 0 ? stripes : Math.max(2.5, stripes) + under;
  out[0] = x, out[1] = band(Math.min(7.4, at)), out[2] = z;
};

/** Skin, flesh that gets paler, and a stone. */
export const stoned: Lay = (x, y, z, isSkin, mould, out) => {
  const stone = 0.31 - far(x, y - 0.66, z), deep = isSkin ? 0 : -MOULD_FIELDS[mould].field(x, y, z);
  const at = stone > -0.03 ? 5 + clamp(stone * 14, -0.5, 1.5) : deep < 0.07 ? 0.5 + deep / 0.14 : 1 + clamp((deep - 0.07) / 0.09, 0, 3.4);
  out[0] = x, out[1] = band(at), out[2] = z;
};

/** Layers with cream and jam between them, cream on them, and a cherry on top. */
export const tiered: Lay = (x, y, z, _, __, out) => {
  const cherry = far(x, y - CAKE.cherry, z) - 0.27, tier = (0.94 - y) / 0.315;
  // From the middle of a sponge up and down to the jam.
  const layer = 7 - 3.4 * clamp(1.7 * Math.abs(tier - Math.round(tier)) - 0.02, 0, 1), at = layer + (1.7 - layer) * clamp((y - 0.9) / 0.06, 0, 1);
  out[0] = x, out[1] = band(y > 1 ? Math.min(at, 0.5 + clamp(14 * (cherry - 0.02), 0, 1.2)) : at), out[2] = z;
};

/** A bell that is clear at its top and gets deeper towards its hem, and arms in another colour. */
export const bell: Lay = (x, y, z, _, __, out) => {
  out[0] = x, out[1] = band(clamp(4.5 + (y / MEDUSA - 1.14) * 4, 0.6, 7.4)), out[2] = z;
};

/** Straight up as they are, but bent into a windmill: the shader winds the bands around the middle, and they lag behind on the way out. */
export const windmill: Lay = (x, _, z, __, ___, out) => {
  out[0] = x, out[1] = far(x, z), out[2] = z;
};
