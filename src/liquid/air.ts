import * as THREE from "three";
import { CORES, coreField } from "../geometry/core";
import { GRAIN, SPECK, toRest, toWorld, type Pocket, type Pose } from "./pocket";

/** The slowest wave in a pocket as wide as most of them, and the next one, in radians per second. */
const SWAY = 13, HEAVE = 18;
/** The surface never leans more than this. */
const STEEPEST = 0.75;
/** How fast a level without weight bends, in radians per second, and how much it would like to. */
const LOOSEN = 6, ROUND = 1.2;
/** How much a jelly that is stopped in its fall bends the level the other way, and at most. */
const DENT = 0.3, DEEPEST = 0.6;
/** From this distance on, seen from the middle of the piece, the middle of the air is stored as the bend of a level. */
const FAR = 1.5;
/** How fast the liquid slows a bubble down, for a damping ratio of 1, and how strongly the wall pushes one back. */
const RUB = 100, WALL = 150;
const FASTEST = 3.5;
/** The slowest wobble of a bubble, in radians per second, and how much a wall that it touches flattens it. */
const WOBBLE = 22, PRESSED = 1.1;
/** A bubble is never longer than this in any direction. */
const STRETCH = 0.55;

/** Six different numbers of a symmetric matrix: xx, yy, zz, xy, yz, zx. */
export type Six = [number, number, number, number, number, number];

/** A bubble. The places are in the world, seen from the middle of the piece. */
interface Ball {
  readonly at: THREE.Vector3;
  readonly speed: THREE.Vector3;
  /** How much it differs from a sphere, and the change of that per second. */
  readonly shape: Six;
  readonly swing: Six;
}

/**
 * The air in a pocket. With weight the liquid has a level, which leans and bends as it sloshes. Without, surface tension
 * makes a bubble. Both are balls, and the middle of a level is only very far away, so one goes over into the other.
 */
export interface Air {
  /** Slope of the level along x and z, how much it bends up at the wall, and their change per second. */
  leanX: number;
  leanZ: number;
  swingX: number;
  swingZ: number;
  bend: number;
  bending: number;
  /** Instead of all of these. */
  ball: Ball | null;
}

export const levelAir = (): Air => ({ leanX: 0, leanZ: 0, swingX: 0, swingZ: 0, bend: 0, bending: 0, ball: null });

export function copyAir({ ball, ...level }: Air): Air {
  return { ...level, ball: ball && { at: ball.at.clone(), speed: ball.speed.clone(), shape: [...ball.shape], swing: [...ball.swing] } };
}

/** Where dot(slope, x) - height - x·curve·x is above 0 there is air. `x` is in the world, seen from the middle of the piece. */
export interface Surface {
  readonly slope: THREE.Vector3;
  readonly height: number;
  readonly curve: Six;
}

export const aboveSurface = ({ slope, height, curve }: Surface, { x, y, z }: THREE.Vector3): number =>
  slope.x * x + slope.y * y + slope.z * z - height - times(curve, x, y, z);

const times = ([xx, yy, zz, xy, yz, zx]: Six, x: number, y: number, z: number): number =>
  xx * x * x + yy * y * y + zz * z * z + 2 * (xy * x * y + yz * y * z + zx * z * x);

const upOf = ({ leanX, leanZ }: Air): THREE.Vector3 => new THREE.Vector3(-leanX, 1, -leanZ).normalize();

/** What the piece did in a step: the change of its speed, and where it was before. */
interface Jolt {
  readonly change: THREE.Vector3;
  readonly pose: Pose;
  readonly last: Pose;
}

/** `gravity` is that of the jelly, with 0 for none. Returns whether the air has come to rest, if the piece has. */
export function moveAir(pocket: Pocket, jolt: Jolt, damping: number, dt: number, gravity: number): boolean {
  const { air } = pocket;
  const steps = Math.ceil(dt * 240), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    if (air.ball) floatBall(pocket, air.ball, jolt, damping, h, dt, gravity);
    else slosh(air, jolt.change, damping, h, dt, gravity);
    exchange(air, gravity);
  }
  const { ball, leanX, leanZ, swingX, swingZ, bend, bending } = air;
  if (ball) return ball.speed.length() < 0.004 && Math.hypot(...ball.swing) < 0.02;
  if (gravity === 0 || Math.hypot(leanX, leanZ) > 0.004 || Math.hypot(swingX, swingZ) > 0.05 || Math.abs(bend) > 0.004 || Math.abs(bending) > 0.05) return false;
  Object.assign(air, levelAir());
  return true;
}

function slosh(air: Air, { x, y, z }: THREE.Vector3, damping: number, h: number, dt: number, gravity: number): void {
  // How heavy the liquid feels: 1 at rest, 0 in free fall.
  const weight = gravity === 0 ? 0 : THREE.MathUtils.clamp(1 + y / dt / gravity, 0, 3), held = Math.min(1, weight);
  if (gravity > 0) {
    // A jelly that starts, stops or lands leaves its liquid behind for a moment.
    const push = (change: number) => -THREE.MathUtils.clamp(change / gravity / dt, -2, 2) * SWAY ** 2 * h;
    const fade = Math.exp(-2 * damping * SWAY * h);
    air.swingX = (air.swingX + push(x) - SWAY ** 2 * h * held * air.leanX) * fade;
    air.swingZ = (air.swingZ + push(z) - SWAY ** 2 * h * held * air.leanZ) * fade;
    air.leanX += air.swingX * h;
    air.leanZ += air.swingZ * h;
    const lean = Math.hypot(air.leanX, air.leanZ);
    if (lean > STEEPEST) air.leanX *= STEEPEST / lean, air.leanZ *= STEEPEST / lean;
  }
  const goal = weight < 1 ? ROUND * (1 - weight) : -DENT * (weight - 1), rate = LOOSEN + (HEAVE - LOOSEN) * held;
  air.bending = (air.bending + rate ** 2 * (goal - air.bend) * h) * Math.exp(-2 * Math.max(0.35, damping) * rate * h);
  air.bend = Math.max(-DEEPEST, air.bend + air.bending * h);
}

function floatBall(pocket: Pocket, { at, speed, shape, swing }: Ball, { change, pose, last }: Jolt, damping: number, h: number, dt: number, gravity: number): void {
  const rest = toRest(pose, pose.place.x + at.x, pose.place.y + at.y, pose.place.z + at.z);
  // The liquid turns with the jelly and takes the bubble along.
  const flow = at.clone().sub(toWorld(last, rest.x, rest.y, rest.z).sub(last.place)).divideScalar(dt).clampLength(0, FASTEST);
  // A bubble goes where the liquid does not, with twice the acceleration, because only the liquid around it has weight.
  const push = change.clone().divideScalar(dt).setY(change.y / dt + gravity).multiplyScalar(2).clampLength(0, 400);
  const { depth, inward } = wallAt(pocket, rest, pose), into = Math.max(0, freeRadius(pocket) - pocket.size * depth);
  if (gravity === 0) push.addScaledVector(inward, WALL * into);
  const slow = Math.exp(-RUB * damping ** 2 * h);
  speed.addScaledVector(push, h).sub(flow).multiplyScalar(slow).add(flow).clampLength(0, FASTEST);
  at.addScaledVector(speed, h);

  const fade = Math.exp(-2 * damping * WOBBLE * h), { x, y, z } = push, strong = push.length() + 1e-6;
  const squeeze = 0.0035 * Math.min(strong, 200) / strong ** 2, touch = Math.min(0.5, (PRESSED * into) / freeRadius(pocket));
  const goal = apart([
    squeeze * x * x + touch * inward.x ** 2, squeeze * y * y + touch * inward.y ** 2, squeeze * z * z + touch * inward.z ** 2,
    squeeze * x * y + touch * inward.x * inward.y, squeeze * y * z + touch * inward.y * inward.z, squeeze * z * x + touch * inward.z * inward.x,
  ]);
  for (let k = 0; k < 6; k++) {
    swing[k] = (swing[k]! + WOBBLE ** 2 * (goal[k]! - shape[k]!) * h) * fade;
    shape[k] = THREE.MathUtils.clamp(shape[k]! + swing[k]! * h, -STRETCH, STRETCH);
  }
}

/** Without its mean, which would only change the volume. */
function apart([xx, yy, zz, xy, yz, zx]: Six): Six {
  const mean = (xx + yy + zz) / 3;
  return [xx - mean, yy - mean, zz - mean, xy, yz, zx];
}

/** Stores a level that has become round as a bubble, and a bubble that has risen far as a level. */
function exchange(air: Air, gravity: number): void {
  const { ball } = air;
  if (!ball) {
    if (air.bend < 1 / FAR) return;
    const up = upOf(air), away = 1 / air.bend;
    air.ball = { at: up.clone().multiplyScalar(away), speed: up.multiplyScalar(-air.bending * away ** 2).clampLength(0, FASTEST), shape: [0, 0, 0, 0, 0, 0], swing: [0, 0, 0, 0, 0, 0] };
    return;
  }
  const away = ball.at.length();
  if (gravity === 0 || away < 1.01 * FAR || ball.at.y < 0.8 * away) return;
  const { x, y, z } = ball.at;
  Object.assign(air, levelAir(), { leanX: -x / y, leanZ: -z / y, bend: 0.98 / FAR, bending: -ball.speed.dot(ball.at) / away ** 3 });
}

/** How far a point at rest is from the wall of the pocket, negative outside, and the way back in, in the world. */
function wallAt({ mould }: Pocket, { x, y, z }: THREE.Vector3, { back }: Pose): { depth: number; inward: THREE.Vector3 } {
  const field = coreField(CORES[mould]), e = 0.01, here = field(x, y, z);
  const inward = new THREE.Vector3(here - field(x + e, y, z), here - field(x, y + e, z), here - field(x, y, z + e));
  return { depth: -here, inward: inward.applyMatrix3(back.clone().transpose()).normalize() };
}

/** Of the ball that all the air in a pocket makes, in the world. */
const freeRadius = ({ points, volume, size }: Pocket): number => size * Math.cbrt(Math.max(1e-7, (0.75 / Math.PI) * ((points.length / 3) * SPECK - volume)));

/** Finds the surface of the liquid: as much of the pocket lies below it as there is liquid. `sorted` has room for one number per point, or for a part of them, which is less exact. */
export function findSurface(pocket: Pocket, pose: Pose, sorted: Float32Array): Surface {
  return pocket.air.ball ? aroundBall(pocket, pocket.air.ball, pose, sorted) : overLevel(pocket, pose, sorted);
}

function overLevel({ points, volume, air }: Pocket, { turn, middle }: Pose, sorted: Float32Array): Surface {
  const up = upOf(air), { bend } = air, [a, b, c, d, e, f, g, h, n] = turn.elements as [number, number, number, number, number, number, number, number, number];
  // The distance to the middle of the ball, less that of the middle of the piece. It stays exact for a flat level.
  const across = up.clone().applyMatrix3(turn.clone().transpose()), stride = strideOf(points, sorted);
  for (let k = 0, i = 0; k < sorted.length; k++, i += 3 * stride) {
    const u = points[i]! - middle.x, v = points[i + 1]! - middle.y, w = points[i + 2]! - middle.z;
    const height = across.x * u + across.y * v + across.z * w;
    if (bend === 0) {
      sorted[k] = height;
      continue;
    }
    const x = a * u + d * v + g * w, y = b * u + e * v + h * w, z = c * u + f * v + n * w;
    sorted[k] = (2 * height - bend * (x * x + y * y + z * z)) / (1 + Math.hypot(bend * x - up.x, bend * y - up.y, bend * z - up.z));
  }
  const level = fillUp(sorted, volume / stride);
  if (level === EMPTY) return { slope: up, height: EMPTY, curve: [0, 0, 0, 0, 0, 0] };
  const part = 1 / Math.max(0.05, 1 - bend * level), curve = 0.5 * bend * part;
  return { slope: up.multiplyScalar(part), height: (level - 0.5 * bend * level ** 2) * part, curve: [curve, curve, curve, 0, 0, 0] };
}

function aroundBall(pocket: Pocket, { at, shape }: Ball, pose: Pose, sorted: Float32Array): Surface {
  const { points, volume, sides } = pocket, { turn, middle } = pose;
  // Far away it has to be a sphere, as the bend of a level can be nothing else.
  const own = 1 - THREE.MathUtils.smoothstep(at.length(), 0.6 * FAR, FAR);
  const metric = shape.map((s, k) => own * s + (k < 3 ? 1 : 0)) as Six, [xx, yy, zz, xy, yz, zx] = metric;
  const free = freeRadius(pocket) * Math.cbrt(Math.sqrt(xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * zx) + zx * (xy * yz - yy * zx)));
  const rest = toRest(pose, pose.place.x + at.x, pose.place.y + at.y, pose.place.z + at.z);
  const room = sides.reduce((least, { normal, reach }) => Math.min(least, reach - normal.dot(rest)), -coreField(CORES[pocket.mould])(rest.x, rest.y, rest.z));
  // A whole ball has a known radius. That of a part of one is counted.
  const whole = THREE.MathUtils.smoothstep(pocket.size * room, 1.15 * free, 1.35 * free);
  let radius = free;
  if (whole < 1) {
    const [a, b, c, d, e, f, g, h, n] = turn.elements as [number, number, number, number, number, number, number, number, number];
    const stride = strideOf(points, sorted);
    for (let k = 0, i = 0; k < sorted.length; k++, i += 3 * stride) {
      const u = points[i]! - middle.x, v = points[i + 1]! - middle.y, w = points[i + 2]! - middle.z;
      sorted[k] = -Math.sqrt(times(metric, a * u + d * v + g * w - at.x, b * u + e * v + h * w - at.y, c * u + f * v + n * w - at.z));
    }
    radius = Math.max(0.01, -fillUp(sorted, volume / stride) * (1 - whole) + free * whole);
  }
  const half = 0.5 / radius, { x, y, z } = at;
  const slope = new THREE.Vector3(xx * x + xy * y + zx * z, xy * x + yy * y + yz * z, zx * x + yz * y + zz * z).divideScalar(radius);
  return { slope, height: half * (times(metric, x, y, z) - radius ** 2), curve: metric.map((m) => m * half) as Six };
}

/** Every which of the points has room in the list. */
const strideOf = (points: Float32Array, sorted: Float32Array): number => Math.max(1, Math.floor(points.length / 3 / Math.max(1, sorted.length)));

/** Below every pocket. */
const EMPTY = -1e3;

/** The height up to which as many of the points lie as the volume takes. */
function fillUp(heights: Float32Array, volume: number): number {
  heights.sort();
  const last = heights.length - 1;
  if (volume <= 0 || last < 0) return EMPTY;
  if (last === 0) return heights[0]! + GRAIN / 2;
  const k = Math.min(last - 1e-3, volume / SPECK), low = Math.max(0, Math.floor(k));
  return heights[low]! + (heights[low + 1]! - heights[low]!) * (k - low);
}
