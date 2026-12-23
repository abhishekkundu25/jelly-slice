import type { MouldId } from "../core/types.ts";
import type { Field } from "./polygonise.ts";

export interface MouldField {
  readonly field: Field;
  readonly low: readonly [number, number, number];
  readonly high: readonly [number, number, number];
}

function smoothMin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * h * k) / 6;
}

function smoothMax(a: number, b: number, k: number): number {
  return -smoothMin(-a, -b, k);
}

function smoothStep(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * t * (t * (6 * t - 15) + 10);
}

/** 1 on the crest of a flute, 0 in the groove. */
function flute(angle: number, count: number): number {
  const c = Math.cos((angle * count) / 2);
  return (Math.sqrt(c * c + 0.2) - 0.4472) / 0.6482;
}

const pudding: Field = (x, y, z) => {
  const r = Math.hypot(x, z);
  const groove = 1 - flute(Math.atan2(z, x), 12);

  const lowerDepth = 0.13 * smoothStep(0.02, 0.3, y) * smoothStep(0.1, 0.6, r);
  const lower = smoothMax((r - (1.03 - 0.2 * y) + lowerDepth * groove) * 0.95, y - 0.58, 0.22);
  const upperDepth = 0.1 * smoothStep(0.1, 0.45, r);
  const upper = smoothMax((r - (0.87 - 0.24 * y) + upperDepth * groove) * 0.95, y - 1.04, 0.2);
  const tiers = smoothMin(lower, upper, 0.12);

  const crown = Math.hypot(r - 0.37, (y - 1.06) * 1.05) - 0.16;
  const dimple = Math.hypot(r, y - 1.25) - 0.27;
  const top = smoothMax(smoothMin(tiers, crown, 0.14), -dimple, 0.14);
  return smoothMax(top, -y, 0.2);
};

const cube: Field = (x, y, z) => {
  const half = 0.7;
  const round = 0.09;
  const qx = Math.abs(x) - half + round;
  const qy = Math.abs(y - half) - half + round;
  const qz = Math.abs(z) - half + round;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) +
    Math.min(Math.max(qx, qy, qz), 0) -
    round
  );
};

const ring: Field = (x, y, z) => {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);
  const crest = flute(angle + 0.45 * y, 12);
  const major = 0.64;
  const dx = r - major;
  const dy = Math.max(y - 0.42, 0);
  const outward = smoothStep(-0.12, 0.3, dx);
  const width = 0.375 - 0.03 * Math.min(y, 0.42) + 0.035 * outward;
  const across = dy > 0 ? Math.hypot(dx, dy * 0.78) : Math.abs(dx);
  const depth = 0.095 * (0.25 + 0.75 * smoothStep(-0.1, 0.25, dx + dy * 0.5)) * smoothStep(0.03, 0.18, y);
  const body = across - width + depth * (1 - crest);
  return smoothMax(body * 0.93, -y, 0.2);
};

const dome: Field = (x, y, z) => {
  const r = Math.hypot(x, z);
  const shell = (Math.hypot(r, Math.max(y, -0.2) * 0.96) - 1.02) * 0.98;
  return smoothMax(shell, -y, 0.2);
};

const heart: Field = (x, y, z) => {
  const hx = x * 1.2;
  const hz = 0.1 - z * 1.2;
  const outline = (hx * hx + hz * hz - 1 - 1.35 * Math.cbrt(hx * hx + 0.003) * hz) * 0.38 + 0.11 * y;
  const top = y - 1.0 + 0.16 * (x * x + z * z);
  return smoothMax(smoothMax(outline, top, 0.34), -y, 0.2);
};

const star: Field = (x, y, z) => {
  const r = Math.hypot(x, z);
  const turn = Math.acos(0.84 * Math.cos(5 * Math.atan2(x, -z))) / 5;
  const radius = 1 / (0.72 * Math.cos(turn) + 1.75 * Math.sin(turn));
  const outline = (r - radius) * 0.74 + 0.1 * y;
  const top = y - 1.0 + 0.16 * r * r;
  return smoothMax(smoothMax(outline, top, 0.3), -y, 0.2);
};

function ellipsoid(
  x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number,
): number {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  const dz = (z - cz) / rz;
  const k0 = Math.sqrt(dx * dx + dy * dy + dz * dz + 1e-9);
  const k1 = Math.sqrt((dx / rx) ** 2 + (dy / ry) ** 2 + (dz / rz) ** 2 + 1e-9);
  return (k0 * (k0 - 1)) / k1;
}

const bear: Field = (x, y, z) => {
  const ax = Math.abs(x);
  let d = ellipsoid(ax, y, z, 0, 0.46, -0.04, 0.6, 0.48, 0.52);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.99, 0.0, 0.5, 0.39, 0.44), 0.14);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.37, 1.27, -0.04, 0.175, 0.175, 0.14), 0.11);
  d = smoothMax(d, -ellipsoid(ax, y, z, 0.39, 1.3, 0.115, 0.09, 0.095, 0.08), 0.09);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.88, 0.36, 0.23, 0.165, 0.19), 0.12);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.955, 0.53, 0.1, 0.075, 0.075), 0.08);
  d = smoothMax(d, -ellipsoid(ax, y, z, 0.215, 1.09, 0.435, 0.07, 0.08, 0.08), 0.09);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.52, 0.6, 0.27, 0.18, 0.165, 0.3), 0.12);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.4, 0.21, 0.33, 0.24, 0.23, 0.38), 0.12);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.42, 0.26, 0.66, 0.215, 0.24, 0.13), 0.1);
  return smoothMax(d, -y, 0.2);
};

/** Sits upright and looks to the front, with ears that flop. */
const bunny: Field = (x, y, z) => {
  const ax = Math.abs(x);
  let d = ellipsoid(ax, y, z, 0, 0.42, -0.1, 0.53, 0.47, 0.5);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.94, 0.06, 0.43, 0.37, 0.4), 0.12);
  // The ears lean outwards.
  const ear = ax - 0.18 - 0.22 * (y - 1.2);
  d = smoothMin(d, ellipsoid(ear, y, z, 0, 1.42, -0.04, 0.15, 0.37, 0.125), 0.09);
  d = smoothMax(d, -ellipsoid(ear, y, z, 0, 1.46, 0.12, 0.075, 0.25, 0.075), 0.07);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.1, 0.84, 0.4, 0.15, 0.125, 0.13), 0.06);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.93, 0.5, 0.075, 0.06, 0.07), 0.05);
  d = smoothMax(d, -ellipsoid(ax, y, z, 0.2, 1.07, 0.42, 0.075, 0.095, 0.1), 0.05);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.2, 0.46, 0.38, 0.14, 0.2, 0.17), 0.08);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.33, 0.15, 0.36, 0.19, 0.17, 0.38), 0.09);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.34, -0.62, 0.2, 0.2, 0.18), 0.07);
  return smoothMax(d, -y, 0.2);
};

/** A bath duck, turned so that it is seen from the side and a little from the front. */
const duck: Field = (worldX, y, worldZ) => {
  const x = 0.8 * worldX + 0.6 * worldZ - 0.015;
  const z = Math.abs(0.8 * worldZ - 0.6 * worldX - 0.041);
  let d = ellipsoid(x, y, z, -0.08, 0.38, 0, 0.74, 0.43, 0.54);
  d = smoothMin(d, ellipsoid(x, y, z, -0.74, 0.68, 0, 0.2, 0.17, 0.22), 0.3);
  d = smoothMin(d, ellipsoid(x, y, z, 0.3, 1.04, 0, 0.4, 0.38, 0.38), 0.14);
  // The bill is a flat scoop with its tip up.
  const lift = 0.35 * Math.max(0, x - 0.68) ** 2;
  d = smoothMin(d, ellipsoid(x, y - lift, z, 0.74, 0.96, 0, 0.25, 0.09, 0.21), 0.07);
  d = smoothMax(d, -ellipsoid(x, y, z, 0.6, 1.16, 0.25, 0.08, 0.085, 0.08), 0.08);
  d = smoothMin(d, ellipsoid(x, y - 0.18 * (0.1 - x), z, -0.14, 0.45, 0.5, 0.4, 0.21, 0.14), 0.05);
  return smoothMax(d, -y, 0.2);
};

/** Stands on eight arms with tips that curl up. */
const octopus: Field = (x, y, z) => {
  const ax = Math.abs(x);
  let d = ellipsoid(ax, y, z, 0, 0.92, -0.02, 0.56, 0.5, 0.53);
  d = smoothMin(d, ellipsoid(ax, y, z, 0, 0.42, 0, 0.45, 0.36, 0.45), 0.16);
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x) / (Math.PI / 4);
  const side = r * Math.sin((angle - Math.floor(angle) - 0.5) * (Math.PI / 4));
  const middle = 0.15 + 0.24 * (1 - smoothStep(0.2, 0.65, r)) + 0.2 * smoothStep(0.72, 1.1, r);
  const past = Math.max(r - 0.98, 0);
  const arm = Math.hypot(side, 0.9 * (y - middle), past) - (0.185 - 0.055 * smoothStep(0.4, 1.05, r));
  d = smoothMin(d, 0.9 * arm, 0.09);
  d = smoothMin(d, ellipsoid(ax, y, z, 0.22, 0.95, 0.45, 0.15, 0.17, 0.12), 0.05);
  d = smoothMax(d, -ellipsoid(ax, y, z, 0.2, 0.95, 0.57, 0.075, 0.095, 0.08), 0.03);
  d = smoothMax(d, -ellipsoid(ax, y, z, 0, 0.72, 0.49, 0.085, 0.065, 0.12), 0.04);
  return smoothMax(d, -y, 0.2);
};

/** A slice of a round fruit that lies flat, with its rind to the front left. Its middle is also in render/media.ts. */
const wedge: Field = (x, y, z) => {
  const dx = x - 0.5, dz = z + 0.9;
  // Along the axis of symmetry, away from the tip, and to its side.
  const along = -0.47 * dx + 0.8827 * dz, aside = Math.abs(0.8827 * dx + 0.47 * dz);
  const flat = smoothMax(Math.hypot(dx, dz) - 1.85, 0.8192 * aside - 0.5736 * along, 0.26);
  return smoothMax(flat, Math.abs(y - 0.34) - 0.34, 0.2);
};

/** A round slice across a whole fruit. */
const wheel: Field = (x, y, z) => smoothMax(Math.hypot(x, z) - 1.1, Math.abs(y - 0.29) - 0.29, 0.2);

/** How many thorns the burr has, and how round, how long and how thick they are. */
const THORNS = 26, BALL = 0.56, THORN = 0.52, FOOT = 0.2;
/** Evenly spread directions. */
const thorns = Array.from({ length: THORNS }, (_, i): readonly [number, number, number] => {
  const y = 1 - (2 * i + 1) / THORNS, wide = Math.sqrt(1 - y * y), angle = i * Math.PI * (3 - Math.sqrt(5));
  return [wide * Math.cos(angle), y, wide * Math.sin(angle)];
});
const BURR_MIDDLE = BALL + THORN;

/** A ball full of thorns. */
const burr: Field = (x, worldY, z) => {
  const y = worldY - BURR_MIDDLE, r = Math.hypot(x, y, z);
  let along = -Infinity;
  for (const [a, b, c] of thorns) along = Math.max(along, a * x + b * y + c * z);
  const aside = Math.sqrt(Math.max(0, r * r - along * along)), slim = FOOT / THORN;
  const thorn = (aside - slim * (BALL + THORN - along)) / Math.hypot(1, slim);
  return smoothMin(r - BALL, thorn, 0.08);
};

/** From one ball to another, and all that is between them. */
function bone(x: number, y: number, z: number, a: readonly number[], b: readonly number[], ra: number, rb: number): number {
  const [ax, ay, az] = a as [number, number, number], dx = b[0]! - ax, dy = b[1]! - ay, dz = b[2]! - az;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy, z - az - t * dz) - ra - t * (rb - ra);
}

/** A thick roll that lies along x. */
export const ROLL = { radius: 0.72, half: 0.86 } as const;
const roll: Field = (x, y, z) => smoothMax(Math.hypot(y - ROLL.radius, z) - ROLL.radius, Math.abs(x) - ROLL.half, 0.2);

/** The head of a cat, as long as a loaf: every slice is one again. It lies along x and looks both ways. */
const cat: Field = (x, y, z) => {
  const aside = Math.abs(z), head = ellipsoid(aside, y, 0, 0, 0.62, 0, 0.76, 0.62, 1);
  const ear = bone(aside, y, 0, [0.42, 0.88, 0], [0.56, 1.36, 0], 0.27, 0.07);
  return smoothMax(smoothMin(head, ear, 0.1), Math.abs(x) - 0.7, 0.2);
};

/** Where its middle is, and the radius of the ball. */
export const PLANET = { middle: 0.74, radius: 0.72 } as const;
const planet: Field = (x, y, z) => {
  const wide = Math.hypot(x, z), up = y - PLANET.middle;
  const ring = Math.hypot(Math.max(Math.abs(wide - 0.86) - 0.22, 0), Math.max(Math.abs(up) - 0.012, 0)) - 0.05;
  return smoothMin(Math.hypot(wide, up) - PLANET.radius, ring, 0.05);
};

const avocado: Field = (x, y, z) => {
  const wide = Math.hypot(x, z);
  return smoothMin(Math.hypot(wide, y - 0.7) - 0.7, Math.hypot(wide, y - 1.42) - 0.36, 0.75);
};

const egg: Field = (x, y, z) => {
  const slim = 1 + 0.17 * (y - 0.82);
  return ellipsoid(x * slim, y, z * slim, 0, 0.82, 0, 0.66, 0.82, 0.66);
};

/** So many arms hang from its bell, and one that is thick in the middle. */
const ARMS = 6;
export const MEDUSA = 0.88;
const medusa: Field = (nearX, low, nearZ) => {
  // Drawn larger than it is, or it would have more triangles than any other.
  const x = nearX / MEDUSA, y = low / MEDUSA, z = nearZ / MEDUSA;
  const wide = Math.hypot(x, z), angle = Math.atan2(z, x), hem = 0.05 * Math.cos(2 * ARMS * angle) * smoothStep(1.45, 1.1, y);
  let d = smoothMax(ellipsoid(wide - hem, y, 0, 0, 1.2, 0, 0.84, 0.74, 1), 1.14 - y, 0.14);
  d = smoothMax(d, -ellipsoid(x, y, z, 0, 1.08, 0, 0.56, 0.3, 0.56), 0.1);
  const turn = (Math.PI * 2) / ARMS, near = Math.round(angle / turn) * turn, sway = 0.1 * Math.sin(4.6 * y + 2.4 * near);
  const along = wide * Math.cos(angle - near) - 0.6 + 0.1 * (1.2 - y) * Math.cos(3 * near), aside = wide * Math.sin(angle - near) - sway;
  const arm = 0.94 * Math.hypot(along, aside, Math.max(0.08 - y, y - 1.28, 0)) - 0.05 - 0.05 * y;
  const heart = Math.hypot(x - 0.05 * Math.sin(5 * y), z - 0.05 * Math.cos(5 * y), Math.max(0.42 - y, y - 1.4, 0)) - 0.14 - 0.05 * Math.cos(14 * y);
  return MEDUSA * smoothMin(d, smoothMin(arm, heart, 0.05), 0.09);
};

/** Blobs of cream around the rim of the cake, and the cherry on it. */
export const CAKE = { height: 1.0, radius: 0.84, blobs: 9, cherry: 1.28 } as const;
const cake: Field = (x, y, z) => {
  const wide = Math.hypot(x, z), turn = (Math.PI * 2) / CAKE.blobs, off = Math.atan2(z, x), near = off - Math.round(off / turn) * turn;
  let d = smoothMax(wide - CAKE.radius, Math.abs(y - CAKE.height / 2) - CAKE.height / 2, 0.16);
  d = smoothMin(d, ellipsoid(wide * Math.cos(near), y, wide * Math.sin(near), 0.62, CAKE.height + 0.03, 0, 0.2, 0.17, 0.2), 0.05);
  return smoothMin(d, Math.hypot(wide, y - CAKE.cherry) - 0.27, 0.04);
};

function around(field: Field, radius: number, height: number): MouldField {
  return { field, low: [-radius, -0.1, -radius], high: [radius, height + 0.1, radius] };
}

export const MOULD_FIELDS: Record<MouldId, MouldField> = {
  pudding: around(pudding, 1.15, 1.25),
  cube: around(cube, 0.8, 1.45),
  ring: around(ring, 1.2, 1.05),
  heart: around(heart, 1.2, 1.05),
  star: around(star, 1.2, 1.05),
  dome: around(dome, 1.15, 1.15),
  bear: around(bear, 0.9, 1.5),
  bunny: around(bunny, 0.95, 1.85),
  duck: around(duck, 1.1, 1.5),
  octopus: around(octopus, 1.25, 1.5),
  wedge: around(wedge, 1.5, 0.68),
  wheel: around(wheel, 1.15, 0.58),
  burr: around(burr, 1.15, 2 * BURR_MIDDLE),
  roll: around(roll, 0.95, 1.44),
  cat: around(cat, 0.9, 1.5),
  planet: around(planet, 1.2, 1.5),
  avocado: around(avocado, 0.8, 1.85),
  egg: around(egg, 0.75, 1.7),
  medusa: around(medusa, 0.88, 1.72),
  cake: around(cake, 0.95, 1.6),
};
