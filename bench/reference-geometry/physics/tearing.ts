import type { TearEvent } from "../../../src/core/types.ts";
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
const DIRECTIONS = Array.from({ length: 90 }, (_, i): [number, number, number] => {
  const y = 1 - (2 * i + 1) / 90;
  const angle = i * Math.PI * (3 - Math.sqrt(5));
  return [Math.sqrt(1 - y * y) * Math.cos(angle), y, Math.sqrt(1 - y * y) * Math.sin(angle)];
});
/** Share of the grip that must come away with the hand. */
const TAKEN = 0.92;
/** Depths below the grip at which a tear may run. */
const DEPTHS = [0.05, 0.12, 0.19, 0.26];
/** Half the thickness of the layer in which a tear plane counts the jelly it must part. */
const LAYER = 0.12;
/** Largest share of the body that a pinch can tear out. */
const LARGEST_CHUNK = 0.45;

/**
 * Moves a tear to where it parts the least jelly, weighted by how far that is stretched already, on
 * the condition that what the hand holds comes away. This finds the neck between the hand and the rest.
 */
export function tearAtNeck(pool: Pool, body: Body, held: readonly HeldNode[], tear: TearEvent): TearEvent {
  const { nodeCount, nodeMass, firstNode } = body;
  const { x, nodeStretch } = pool;
  let grip = 0;
  for (const h of held) grip += h.weight * nodeMass[h.node];
  const along = new Float64Array(nodeCount);
  let least = Infinity;
  let best = tear.direction;
  let height = 0;
  for (const n of DIRECTIONS) {
    for (let i = 0; i < nodeCount; i++) {
      const o = 3 * (firstNode + i);
      along[i] = n[0] * x[o] + n[1] * x[o + 1] + n[2] * x[o + 2];
    }
    const sorted = [...held].sort((a, b) => along[b.node] - along[a.node]);
    let taken = 0;
    const last = sorted.find((h) => (taken += h.weight * nodeMass[h.node]) >= TAKEN * grip);
    if (!last) continue;
    for (const depth of DEPTHS) {
      const level = along[last.node] - depth;
      let effort = 0;
      let chunk = 0;
      for (let i = 0; i < nodeCount; i++) {
        if (along[i] > level) chunk += nodeMass[i];
        const away = Math.abs(along[i] - level) / LAYER;
        if (away < 1) effort += ((1 - away) * nodeMass[i]) / nodeStretch[firstNode + i] ** 2;
      }
      if (effort >= least || chunk > LARGEST_CHUNK * body.mass) continue;
      least = effort;
      best = n;
      height = level;
    }
  }
  if (least === Infinity) return tear;
  let start = 0;
  let most = 0;
  for (let i = 0; i < nodeCount; i++) {
    const o = 3 * (firstNode + i);
    if (Math.abs(best[0] * x[o] + best[1] * x[o + 1] + best[2] * x[o + 2] - height) > LAYER || nodeStretch[firstNode + i] < most) continue;
    most = nodeStretch[firstNode + i];
    start = o;
  }
  const off = height - best[0] * x[start] - best[1] * x[start + 1] - best[2] * x[start + 2];
  const point: [number, number, number] = [x[start] + off * best[0], x[start + 1] + off * best[1], x[start + 2] + off * best[2]];
  return { ...tear, point, direction: best };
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
