import type { MouldId } from "../core/types";
import { ROLL } from "../geometry/fields";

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

/** `Math.hypot` takes several times as long, and this runs for every vertex of every new piece. */
const far = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);

/** Rolled up around x. The shader winds it. */
export const rolled: Lay = (_, y, z, __, ___, out) => {
  const up = y - ROLL.radius;
  out[0] = up, out[1] = far(up, z), out[2] = z;
};

