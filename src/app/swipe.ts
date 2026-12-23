import * as THREE from "three";
import type { CutPlane } from "../core/types";
import { vec3 } from "./lab";
import type { Bench, Marks, Pointer, Tool } from "./tool";

/**
 * Share of a piece that a swipe must have crossed to cut it, and share that it must reach `AHEAD` seconds from now at the
 * speed it has. So the jelly opens under the pointer and not only behind it.
 */
const ENOUGH = 0.2, SOON = 0.55, AHEAD = 0.07;
/** A piece smaller than this share of a whole jelly stays as it is, so that a few swipes do not leave a heap of crumbs. */
const SMALLEST = 0.035;
/** A swipe shorter than this is a tap. */
const SHORTEST = 0.15;
/** Pixels between the points where a swipe looks for the jelly. */
const STRIDE = 8;
/** How far each side of a cut slides away from it, and how far the top of a flat cut slides along the swipe. */
const OPENING = 0.12, SLIDE = 0.26;
/** Seconds that this may take. */
const OPENING_TIME = 0.24;
/** Seconds in which an opening piece would cover the rest of its way. */
const OPENING_EASE = 0.05;
/** A push is only given ahead of its frame if that cannot come after the end of `OPENING_TIME`. The app counts no more seconds per frame. */
const LONGEST = 1 / 30;
/** Speeds that a cut gives to the jelly: away from the cut and along the swipe, at the cut, fading over `RIPPLE` into the piece. */
const SNAP = 2.4, SWEEP = 1.5;
const RIPPLE = 0.3;
/** Upward speed of what lies on top of a flat cut. */
const HOP = 1.6;
/** Frames that a cut waits for the worker. Each frame has one cut, so a swipe runs through a heap piece by piece. */
const PATIENCE = 1;
/** Pointer speed in pixels per second that sounds loudest. */
const FAST = 2600;
/** Milliseconds that a swipe stays on the screen, and after which a tool that was put away has forgotten everything. */
const SEEN = 260, FORGOTTEN = 1000;

/** The straight line of a swipe through the jelly. The cut holds `start`, `sweep` and the direction away from the camera. */
interface Line {
  readonly start: THREE.Vector3;
  readonly sweep: THREE.Vector3;
  readonly normal: THREE.Vector3;
  /** How far along `sweep` the pointer is. */
  readonly reach: number;
  /** The same line on the page, from where it met the jelly to the pointer. */
  readonly from: Pointer;
  readonly to: Pointer;
}

interface Due {
  readonly id: number;
  readonly line: Line;
  readonly plane: CutPlane;
  readonly near: number;
  readonly far: number;
}

/** Extent along the swipe of the surface near the cut. Null when the piece lies on one side of it. */
function spanOf({ start, normal, sweep }: Line, p: Float32Array): { near: number; far: number } | null {
  const { x: sx, y: sy, z: sz } = start, { x: nx, y: ny, z: nz } = normal, { x: wx, y: wy, z: wz } = sweep;
  let near = Infinity, far = -Infinity, sides = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]! - sx, y = p[i + 1]! - sy, z = p[i + 2]! - sz;
    const off = x * nx + y * ny + z * nz;
    sides |= off > 0 ? 1 : 2;
    if (off > 0.05 || off < -0.05) continue;
    const t = x * wx + y * wy + z * wz;
    if (t < near) near = t;
    if (t > far) far = t;
  }
  return sides === 3 && far > near ? { near, far } : null;
}

/** Slices jelly along a swipe. A swipe cuts each piece it crosses once, in one straight line, and nothing twice. */
export function createSwipe({ lab, view, audio, stage }: Bench): Tool {
  const marks: Marks = { points: [], cuts: [], pokes: [] };
  /** The pointer now, and where the swipe met the jelly. */
  let at: Pointer | null = null;
  let met: THREE.Vector3 | null = null;
  let pressed = false;
  let moved = false;
  /** Pieces that this swipe has cut or made. */
  let done = new Set<number>();
  let due: Due[] = [];
  let waited = 0;
  let opening: { readonly id: number; readonly from: THREE.Vector3; readonly away: THREE.Vector3; readonly way: THREE.Vector3; readonly line: Line; left: number; fresh: boolean }[] = [];
  /** Whether the pieces have had their push for the next step already. */
  let pushed = false;
  let speed = 0;
  let learned = false;
  let lastSeen = 0;

  /** Pixels per second that the pointer has made over the last `span` milliseconds. */
  function paceOf(span: number): number {
    const now = performance.now(), { points } = marks;
    let way = 0, since = now;
    for (let i = points.length - 1; i > 0 && !points[i]!.first && now - points[i]!.time < span; i--) {
      way += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
      since = points[i - 1]!.time;
    }
    return (1000 * way) / Math.max(16, now - since);
  }

  function reachOut(to: Pointer): void {
    const last = at!;
    const steps = met ? 1 : Math.max(1, Math.ceil(Math.hypot(to.x - last.x, to.y - last.y) / STRIDE));
    for (let i = 1; i <= steps && !met; i++) meet({ x: last.x + ((to.x - last.x) * i) / steps, y: last.y + ((to.y - last.y) * i) / steps });
    at = { ...to };
    moved = true;
    marks.points.push({ ...to, time: performance.now() });
  }

  function meet(point: Pointer): void {
    const hit = lab.hit(view.ray(point.x, point.y));
    if (!hit) return;
    met = new THREE.Vector3(...hit.point);
    audio.expect("part", lab.pieces.get(hit.bodyId)?.size ?? 1);
  }

  function lineTo(to: Pointer, start: THREE.Vector3): Line | null {
    const sweep = view.onFacingPlane(to.x, to.y, start).sub(start);
    if (sweep.length() < SHORTEST) return null;
    const away = view.ray(to.x, to.y).direction.clone();
    // Seen from the side, a swipe from left to right cuts level, so that the top stays on. From above it cuts down.
    away.setY(away.y * THREE.MathUtils.smoothstep(-away.y, 0.5, 0.8)).normalize();
    sweep.addScaledVector(away, -sweep.dot(away));
    const reach = sweep.length();
    sweep.divideScalar(reach);
    return { start: start.clone(), sweep, normal: new THREE.Vector3().crossVectors(away, sweep).normalize(), reach, from: view.pixel(start), to };
  }

  /** Finds the pieces that the swipe has crossed by now. */
  function cross(to: Pointer, start: THREE.Vector3): void {
    const line = lineTo(to, start);
    if (!line) return;
    // Pixels per second, as a distance along the line.
    const pace = pressed ? (paceOf(100) * line.reach) / Math.max(1, Math.hypot(to.x - line.from.x, to.y - line.from.y)) : 0;
    const found: Due[] = [];
    for (const [id, { surface, size }] of [...lab.pieces]) {
      if (size < SMALLEST || done.has(id)) continue;
      const span = spanOf(line, surface.position);
      if (!span) continue;
      const { near, far } = span;
      const share = (reach: number) => (Math.min(reach, far) - Math.max(0, near)) / (far - near);
      if (share(line.reach) < ENOUGH || (line.reach < far && share(line.reach + pace * AHEAD) < SOON)) continue;
      done.add(id);
      found.push({ id, line, plane: { origin: vec3(line.start), normal: vec3(line.normal), roughness: 0, seed: 1 }, near, far });
    }
    due.push(...found.sort((a, b) => a.far - b.far));
  }

  function cutDue(): void {
    due = due.filter(({ id }) => lab.pieces.has(id));
    const [next] = due;
    if (!next || (lab.partner.helps && !lab.partner.knowsCut(lab.pieces.get(next.id)!.state, next.plane) && waited++ < PATIENCE)) return;
    waited = 0;
    cut(due.shift()!);
  }

  function cut({ id, line, plane, near, far }: Due): void {
    const { size, flavour } = lab.pieces.get(id)!;
    const parts = lab.cut(id, plane, false);
    if (parts.length === 0) return;
    learned = true;
    for (const { state } of parts) {
      done.add(state.id);
      const from = lab.centre(state.id);
      const away = line.normal.clone().multiplyScalar(Math.sign(from.clone().sub(line.start).dot(line.normal)));
      const way = away.clone().setY(0).multiplyScalar(OPENING).addScaledVector(line.sweep.clone().setY(0), SLIDE * Math.max(0, away.y) ** 2);
      opening.push({ id: state.id, from, away, way, line, left: OPENING_TIME, fresh: true });
    }
    const [enter, leave] = [near, far].map((t) => line.start.clone().addScaledVector(line.sweep, t)) as [THREE.Vector3, THREE.Vector3];
    const [from, to] = [near, far].map((t) => ({
      x: line.from.x + ((line.to.x - line.from.x) * t) / line.reach,
      y: line.from.y + ((line.to.y - line.from.y) * t) / line.reach,
    })) as [Pointer, Pointer];
    marks.cuts.push({ from, to, time: performance.now() });
    const pan = view.pan(enter.clone().lerp(leave, 0.5));
    audio.part(size, pan);
    audio.poke(0.25 + 0.35 * size, pan);
    stage.splash(vec3(leave), vec3(line.sweep), 0.16 * Math.sqrt(size), flavour);
    view.jolt(0.014 * Math.sqrt(size));
    if (typeof navigator !== "undefined") navigator.vibrate?.(12);
  }

  /** The two sides snap away from the cut and follow the swipe a little, which sends a wobble through them. */
  function snap(id: number, away: THREE.Vector3, { start, sweep, normal }: Line): void {
    const { position: p, velocity: v } = lab.pieces.get(id)!.state;
    const kick = away.clone().multiplyScalar(SNAP).addScaledVector(sweep, SWEEP);
    kick.y = Math.max(0, kick.y);
    const hop = HOP * Math.max(0, away.y) ** 2;
    for (let i = 0; i < p.length; i += 3) {
      const off = Math.abs((p[i]! - start.x) * normal.x + (p[i + 1]! - start.y) * normal.y + (p[i + 2]! - start.z) * normal.z);
      const share = Math.exp(-off / RIPPLE);
      v[i]! += kick.x * share;
      v[i + 1]! += kick.y * share + hop;
      v[i + 2]! += kick.z * share;
    }
  }

  /** Slides the sides of new cuts apart, whatever their weight and shape. */
  function push(): void {
    for (const one of opening) {
      const { id, from, away, way, line } = one;
      const reach = way.length();
      if (reach > 0.03) {
        const gone = lab.centre(id).sub(from).dot(way) / reach;
        const missing = (reach - gone) / OPENING_EASE - lab.velocity(id).dot(way) / reach;
        lab.push(id, way.clone().multiplyScalar(missing / reach));
      }
      if (one.fresh) snap(id, away, line);
      one.fresh = false;
    }
  }

  return {
    hint: "Swipe across the jelly to slice it",
    visual: { type: "none" },
    colliders: [],
    squish: 0,
    marks,
    cursor: "crosshair",
    get learned() {
      return learned;
    },
    get slice() {
      return pressed ? Math.min(1, speed / FAST) * (met ? 1 : 0.45) : 0;
    },
    press(to) {
      at = { ...to };
      met = null;
      pressed = true;
      moved = false;
      done = new Set();
      marks.points.push({ ...to, time: performance.now(), first: true });
      meet(to);
      return true;
    },
    drag(to) {
      if (pressed) reachOut(to);
    },
    lift() {
      pressed = false;
    },
    expect() {
      const now = performance.now();
      if (now - lastSeen > FORGOTTEN) {
        due = [];
        if (!pressed) at = null;
      }
      lastSeen = now;
      if (at && met && (moved || !pressed)) cross(at, met);
      moved = false;
      if (!pressed) at = null;
      due = due.filter(({ id }) => lab.pieces.has(id));
      // Nothing else moves the pieces of a new cut, so the worker can do the next step if it knows this push now.
      const open = opening.length > 0 && opening.every((o) => o.left > LONGEST && lab.pieces.has(o.id));
      if (open) push();
      pushed = open;
      const [next] = due;
      if (next) lab.partner.promise({ state: lab.pieces.get(next.id)!.state, plane: next.plane });
      else if (open) lab.partner.promise(null);
    },
    update(dt) {
      const now = performance.now();
      const { points, cuts } = marks;
      while (points.length > 0 && now - points[0]!.time > SEEN) points.shift();
      while (cuts.length > 0 && now - cuts[0]!.time > SEEN) cuts.shift();
      speed = paceOf(60);
      opening = opening.filter((o) => (o.left -= dt) > 0 && lab.pieces.has(o.id));
      if (!pushed) push();
      pushed = false;
      cutDue();
    },
  };
}
