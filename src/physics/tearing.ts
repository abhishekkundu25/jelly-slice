import type { TearEvent, Vec3 } from "../core/types.ts";
import { openWorkshop, put } from "../wasm/workshop.ts";
import type { Body } from "./body.ts";
import type { Pool } from "./pool.ts";
import type { HeldNode } from "./grabs.ts";
import { pointInCell } from "./surface.ts";

/** Stretch is averaged over this time. The same number is in native/src/surface.rs. */
const MEMORY = 0.06;
export const TEAR_COOLDOWN = 0.35;

/** Updates the smoothed stretch per cell and per node from the current gradients. */
export function updateStretch(pool: Pool, body: Body, dt: number): void {
  pool.kernel.begin_stretch(body.index);
  const { stretchAngle: angle } = pool;
  // Every JavaScript engine rounds these two in its own way, so they cannot move into the kernel.
  for (let c = body.firstCell; c < body.firstCell + body.cellCount; c++) angle[c] = Math.cos(Math.acos(angle[c]) / 3);
  pool.kernel.finish_stretch(body.index, 1 - Math.exp(-dt / MEMORY));
}

/** The most stretched place of the body, if it exceeds the limit. */
export function findTear(pool: Pool, body: Body, limit: number): TearEvent | null {
  const { nodeStretch, cells } = pool;
  let worst = -1;
  let most = limit;
  const end = body.firstCell + body.cellCount;
  for (let cell = body.firstCell; cell < end; cell++) {
    let sum = 0;
    for (let k = 0; k < 8; k++) sum += nodeStretch[cells[cell * 8 + k]];
    if (sum / 8 > most) {
      most = sum / 8;
      worst = cell;
    }
  }
  if (worst < 0) return null;
  const point = new Float64Array(3);
  pointInCell(pool.x, cells, worst, 0.5, 0.5, 0.5, point, 0);
  const direction = principalDirection(pool.gradient, worst * 9);
  if (!direction) return null;
  return { bodyId: body.id, point: [point[0], point[1], point[2]], direction, stretch: most };
}

/** Directions spread evenly over a sphere. */
const DIRECTIONS = Float64Array.from({ length: 270 }, (_, i) => {
  const n = Math.floor(i / 3);
  const y = 1 - (2 * n + 1) / 90;
  const angle = n * Math.PI * (3 - Math.sqrt(5));
  return i % 3 === 1 ? y : Math.sqrt(1 - y * y) * (i % 3 === 0 ? Math.cos(angle) : Math.sin(angle));
});
/** Half the thickness of the layer in which a tear plane counts the jelly it must part. The same number is in native/src/neck.rs. */
const LAYER = 0.12;

/**
 * Moves a tear to where it parts the least jelly, weighted by how far that is stretched already, on
 * the condition that what the hand holds comes away. This finds the neck between the hand and the rest,
 * in native/src/neck.rs.
 */
export function tearAtNeck(pool: Pool, body: Body, held: readonly HeldNode[], tear: TearEvent): TearEvent {
  const { nodeCount, firstNode } = body;
  const x = pool.x.subarray(3 * firstNode, 3 * (firstNode + nodeCount));
  const stretch = pool.nodeStretch.subarray(firstNode, firstNode + nodeCount);
  const kernel = openWorkshop();
  const lists = [
    x, body.nodeMass, stretch, Uint32Array.from(held, (h) => h.node), Float64Array.from(held, (h) => h.weight), DIRECTIONS,
  ].map((list) => put(kernel, list));
  const input = kernel.take_arena(48);
  new Float64Array(kernel.memory.buffer, input, 1)[0] = body.mass;
  new Uint32Array(kernel.memory.buffer, input + 8, 9).set([nodeCount, held.length, DIRECTIONS.length / 3, ...lists]);
  const output = kernel.find_neck(input);
  if (output === 0) return tear;
  const [height] = new Float64Array(kernel.memory.buffer, output, 1);
  const best = 3 * new Uint32Array(kernel.memory.buffer, output + 8, 1)[0];
  const direction: Vec3 = [DIRECTIONS[best], DIRECTIONS[best + 1], DIRECTIONS[best + 2]];
  const along = (o: number) => direction[0] * x[o] + direction[1] * x[o + 1] + direction[2] * x[o + 2];
  let start = 0;
  let most = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (Math.abs(along(3 * i) - height) > LAYER || stretch[i] < most) continue;
    most = stretch[i];
    start = 3 * i;
  }
  const off = height - direction[0] * x[start] - direction[1] * x[start + 1] - direction[2] * x[start + 2];
  const point: Vec3 = [x[start] + off * direction[0], x[start + 1] + off * direction[1], x[start + 2] + off * direction[2]];
  return { ...tear, point, direction };
}

/** World direction of the greatest stretch, by power iteration on F F^T. */
function principalDirection(f: Float64Array, o: number): [number, number, number] | null {
  let x = f[o] + f[o + 1] * 0.7 + f[o + 2] * 0.4;
  let y = f[o + 3] + f[o + 4] * 0.7 + f[o + 5] * 0.4;
  let z = f[o + 6] + f[o + 7] * 0.7 + f[o + 8] * 0.4;
  for (let n = 0; n < 24; n++) {
    const u = f[o] * x + f[o + 3] * y + f[o + 6] * z;
    const v = f[o + 1] * x + f[o + 4] * y + f[o + 7] * z;
    const w = f[o + 2] * x + f[o + 5] * y + f[o + 8] * z;
    x = f[o] * u + f[o + 1] * v + f[o + 2] * w;
    y = f[o + 3] * u + f[o + 4] * v + f[o + 5] * w;
    z = f[o + 6] * u + f[o + 7] * v + f[o + 8] * w;
    const length = Math.hypot(x, y, z);
    if (!(length > 1e-12)) return null;
    x /= length;
    y /= length;
    z /= length;
  }
  return [x, y, z];
}
