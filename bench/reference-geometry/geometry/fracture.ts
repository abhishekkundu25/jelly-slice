import type { CutPlane, Vec3 } from "../../../src/core/types.ts";

/** The cut surface: a height field over a plane, in world space. */
export interface Fracture {
  readonly origin: Vec3;
  readonly normal: Vec3;
  readonly tangentU: Vec3;
  readonly tangentV: Vec3;
  /** Height of the surface above the plane. Never beyond `reach`. */
  height(u: number, v: number): number;
  readonly reach: number;
}

export function createFracture(plane: CutPlane): Fracture {
  const { origin, normal, roughness, seed } = plane;
  const [x, y, z] = normal;
  const sign = z < 0 ? -1 : 1;
  const a = -1 / (sign + z);
  const b = x * y * a;
  const tangentU: Vec3 = [1 + sign * x * x * a, sign * b, -sign * x];
  const tangentV: Vec3 = [b, sign + y * y * a, -y];
  const height = roughness > 0 ? createRelief(roughness, seed) : (): number => 0;
  return { origin, normal, tangentU, tangentV, height, reach: roughness * 1.5 };
}

const DIRECTIONS = Float64Array.from({ length: 512 }, (_, i) => {
  const angle = ((i >> 1) / 256) * 2 * Math.PI;
  return i & 1 ? Math.sin(angle) : Math.cos(angle);
});

/** A repeatable integer from 0 to 255. */
function hash(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return (h ^ (h >>> 15)) & 255;
}

function slopeAt(i: number, j: number, seed: number, x: number, y: number): number {
  const direction = hash(i, j, seed) * 2;
  return DIRECTIONS[direction] * x + DIRECTIONS[direction + 1] * y;
}

function gradientNoise(x: number, y: number, seed: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const sx = fx * fx * fx * (fx * (6 * fx - 15) + 10);
  const sy = fy * fy * fy * (fy * (6 * fy - 15) + 10);
  const low = slopeAt(i, j, seed, fx, fy) * (1 - sx) + slopeAt(i + 1, j, seed, fx - 1, fy) * sx;
  const high = slopeAt(i, j + 1, seed, fx, fy - 1) * (1 - sx) + slopeAt(i + 1, j + 1, seed, fx - 1, fy - 1) * sx;
  return 1.4 * (low * (1 - sy) + high * sy);
}

/** Broad scoops, faint arcs that spread from a point outside like the ribs of a shell, and grain. */
function createRelief(amplitude: number, seed: number): (u: number, v: number) => number {
  const angle = (hash(1, 2, seed) / 256) * 2 * Math.PI;
  const away = 0.9 + 0.5 * (hash(3, 4, seed) / 256);
  const focusU = Math.cos(angle) * away;
  const focusV = Math.sin(angle) * away;
  return (u, v) => {
    const warpU = u + 0.12 * gradientNoise(u * 2.3, v * 2.3, seed + 11);
    const warpV = v + 0.12 * gradientNoise(u * 2.3, v * 2.3, seed + 12);
    const scoops = gradientNoise(warpU * 1.5, warpV * 1.5, seed + 13);
    const lumps = gradientNoise(warpU * 3.7, warpV * 3.7, seed + 14);
    const distance = Math.hypot(warpU - focusU, warpV - focusV);
    const presence = 0.5 + 0.5 * gradientNoise(u * 1.9, v * 1.9, seed + 15);
    const ribs = Math.sin(distance * 30 + 2.5 * lumps) * presence;
    const grain = gradientNoise(warpU * 8.5, warpV * 8.5, seed + 16);
    return amplitude * (0.9 * scoops + 0.3 * lumps + 0.1 * ribs + 0.12 * grain);
  };
}
