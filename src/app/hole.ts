import * as THREE from "three";
import type { DeformedSurface } from "../core/types";
import type { Gadget } from "./gadget";
import { type Piece, vec3 } from "./lab";
import type { Bench, Pointer } from "./tool";

const HOME = new THREE.Vector3(1.9, 1.75, 0);
const OPEN_TIME = 0.6;
const RADIUS = 0.3;
/** How far from the middle a pointer still takes hold of it. */
const HANDLE = 0.45;

/** Pull at distance 1. It falls off with the square of the distance. */
const PULL = 300;
const SOFTNESS = 0.3;
/** Pieces above the second volume feel only this share of it, so they keep their feet while they are eaten. */
const HEAVY = 0.3, LIGHT_VOLUME = 0.5, HEAVY_VOLUME = 1.4;
/** Jelly within this distance that flies past the hole is slowed down at this rate, or it would leave the table. */
const LEASH = 3, BRAKE = 5;
/** The pull surges about as fast as jelly sways, so that even far jelly is rocked. */
const SURGE = 0.5, SURGE_RATE = 19;
/**
 * The tide pinches the nearest jelly within this distance and draws it out into a strand, faster and
 * faster, until it rips off. The rest snaps back and has a moment before the next pinch.
 */
const TIDE = 1.75, PINCH = 0.4;
/** Once the hole has tasted jelly its reach grows, by this much per second and in all, to finish the leftovers. */
const APPETITE = 0.3, MOST_APPETITE = 0.7;
/** Morsels faster than this come by themselves. Slower ones stick to the table and are pinched too. */
const STUCK_SPEED = 1;
const STRAND_SPEED = 2.5, STRAND_HASTE = 9;
const LONGEST_STRAND = 0.9;
const RECOIL = 0.28;

/** Most and least volume ripped off at once. In between, the strand gives way where it is thinnest. */
const LARGEST_BITE = 0.4, SMALLEST_BITE = 0.2;
/** Length over which the thickness of a strand is measured. */
const THICKNESS = 0.14;

/** Pieces up to this volume go down whole, once their middle is this close. */
const MORSEL = 0.42;
const CAPTURE = 0.85;
/** Speed of the fall at distance 1, and the turn per second there. Both grow inwards, which draws a morsel into a spiral. */
const FALL = 1.1, TURN = 3.2, FASTEST_TURN = 15;
/** Seconds until a captured morsel falls at full speed. */
const YIELD_TIME = 0.15;
/** Morsels fall this much faster while the hole closes, to be gone in time. */
const LAST_CALL = 4;
/** The axis that falling jelly circles. */
const AXIS = new THREE.Vector3(0.25, 0.92, 0.3).normalize();
/** A morsel is gone when all of it is this close to the middle. */
const GONE = 0.05;

/** Visible jelly shrinks to nothing between these distances from the middle. */
const HORIZON = 0.12, BEND = 0.6;

const smooth = THREE.MathUtils.smoothstep;

/** Jelly on its way from a piece into the hole. */
interface Strand {
  readonly id: number;
  readonly grab: number;
  readonly at: THREE.Vector3;
  age: number;
}

/** A black hole. It pulls at the jelly, draws it into strands and swallows it bite by bite. */
export function createHole({ lab, view, stage, audio }: Bench): Gadget {
  const centre = HOME.clone();
  const goal = HOME.clone();
  let held = false;
  let on = false;
  /** 0 = closed, 1 = open. */
  let open = 0;
  let strength = 0;
  let feeding = 0;
  let recoil = 0;
  let fed = false;
  let appetite = 0;
  let time = 0;
  let strand: Strand | null = null;
  /** Captured morsels and the seconds since. */
  const falling = new Map<number, number>();

  /** Pulls at every node. */
  function draw({ state }: Piece, dt: number): void {
    const { position: x, velocity: v } = state;
    const share = 1 - (1 - HEAVY) * smooth(state.shape.volume, LIGHT_VOLUME, HEAVY_VOLUME);
    const away = lab.centre(state.id).sub(centre);
    if (away.length() < LEASH) {
      const escape = away.normalize().dot(lab.velocity(state.id));
      if (escape > 0) lab.push(state.id, away.multiplyScalar(-escape * strength * (1 - Math.exp(-BRAKE * dt))));
    }
    const surge = 1 + SURGE * Math.sin(SURGE_RATE * time) * Math.sin(0.13 * SURGE_RATE * time);
    for (let i = 0; i < x.length; i += 3) {
      const dx = centre.x - x[i]!, dy = centre.y - x[i + 1]!, dz = centre.z - x[i + 2]!;
      const square = dx * dx + dy * dy + dz * dz;
      const pull = (share * surge * strength * PULL * dt) / (square + SOFTNESS ** 2) ** 1.5;
      v[i]! += pull * dx;
      v[i + 1]! += pull * dy;
      v[i + 2]! += pull * dz;
    }
  }

  /** Takes hold of the jelly nearest to the hole. */
  function pinch(): void {
    let nearest = (TIDE + appetite) * strength;
    let id = -1;
    const at = new THREE.Vector3(), point = new THREE.Vector3();
    for (const [other, { surface: { position: p }, state }] of lab.pieces) {
      if (falling.has(other)) continue;
      if (state.shape.volume <= MORSEL && lab.velocity(other).length() > STUCK_SPEED) continue;
      for (let i = 0; i < p.length; i += 12) {
        const distance = point.fromArray(p, i).distanceTo(centre);
        if (distance >= nearest) continue;
        nearest = distance;
        id = other;
        at.copy(point);
      }
    }
    if (id >= 0) strand = { id, grab: lab.physics.grab(id, vec3(at), PINCH), at, age: 0 };
  }

  function stretch(one: Strand, dt: number): void {
    one.age += dt;
    const left = one.at.distanceTo(centre);
    one.at.lerp(centre, Math.min(1, ((STRAND_SPEED + STRAND_HASTE * one.age) * dt) / (left + 1e-6)));
    lab.physics.moveGrab(one.grab, vec3(one.at));
    if (left > 0.1 && one.age < LONGEST_STRAND) return;
    const piece = lab.pieces.get(one.id);
    if (piece && piece.state.shape.volume > MORSEL) rip(piece);
    letGo();
    recoil = RECOIL;
  }

  function letGo(): void {
    if (strand) lab.physics.releaseGrab(strand.grab);
    strand = null;
  }

  /** Moves a captured morsel, which is out of physics by now. Returns whether any of it is left. */
  function fall({ state: { position: x } }: Piece, age: number, dt: number): boolean {
    const step = dt * Math.min(1, age / YIELD_TIME);
    const from = new THREE.Vector3(), spin = new THREE.Vector3();
    let farthest = 0;
    for (let i = 0; i < x.length; i += 3) {
      from.fromArray(x, i).sub(centre);
      const r = from.length();
      const left = Math.max(0, r - (FALL * step) / Math.sqrt(r + 0.05));
      farthest = Math.max(farthest, left);
      const turn = Math.min(FASTEST_TURN, TURN / (r + 0.05) ** 1.5) * step;
      spin.crossVectors(AXIS, from).multiplyScalar(turn);
      from.add(spin).setLength(left).add(centre).toArray(x, i);
    }
    return farthest > GONE;
  }

  /** Rips the end of a piece off, across the line to the hole. */
  function rip({ state, size, flavour }: Piece): void {
    const { cells, fill, cellSize } = state.shape.lattice;
    const out = lab.centre(state.id).sub(centre).normalize();
    const parts = Array.from(fill, (share, c) => {
      const middle = new THREE.Vector3();
      for (let k = 0; k < 8; k++) middle.add(new THREE.Vector3().fromArray(state.position, 3 * cells[8 * c + k]!));
      return { at: middle.divideScalar(8).sub(centre).dot(out), volume: share * cellSize ** 3 };
    }).sort((a, b) => a.at - b.at);
    let taken = 0, thinnest = Infinity, depth = 0;
    for (const { at, volume } of parts) {
      taken += volume;
      if (taken < SMALLEST_BITE || (taken > LARGEST_BITE && thinnest < Infinity)) continue;
      const thickness = parts.reduce((sum, part) => sum + (Math.abs(part.at - at) < THICKNESS / 2 ? part.volume : 0), 0);
      if (thickness >= thinnest) continue;
      thinnest = thickness;
      depth = at;
    }
    const origin = centre.clone().addScaledVector(out, depth);
    const seed = Math.floor(Math.random() * 1e6);
    if (lab.cut(state.id, { origin: vec3(origin), normal: vec3(out), roughness: 0.07, seed }, false).length === 0) return;
    audio.tear(0.4 * size, view.pan(origin));
    stage.splash(vec3(origin), vec3(out.negate()), 0.25, flavour);
  }

  function swallow(piece: Piece): void {
    lab.remove(piece.state.id);
    fed = true;
    feeding = Math.min(1, feeding + 0.35 + 2 * piece.state.shape.volume);
    audio.gulp(Math.min(1, 3 * piece.state.shape.volume), view.pan(centre));
  }

  /** Nothing is seen to vanish: the visible surface shrinks towards the middle, where the hole hides it. */
  function warp({ position: p }: DeformedSurface): boolean {
    const bend = BEND * strength;
    let bent = false;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i]! - centre.x, y = p[i + 1]! - centre.y, z = p[i + 2]! - centre.z;
      const square = x * x + y * y + z * z;
      if (square > bend * bend) continue;
      const s = smooth(Math.sqrt(square), HORIZON * strength, bend);
      p[i] = centre.x + s * x;
      p[i + 1] = centre.y + s * y;
      p[i + 2] = centre.z + s * z;
      bent = true;
    }
    return bent;
  }

  return {
    get on() {
      return on;
    },
    set on(value) {
      if (value && open === 0) goal.copy(centre.copy(HOME));
      on = value;
    },
    get present() {
      return open > 0;
    },
    colliders: [],
    press(at) {
      if (!on || open < 0.5) return false;
      held = view.ray(at.x, at.y).distanceToPoint(centre) < HANDLE;
      return held;
    },
    drag(at: Pointer) {
      if (!held) return;
      goal.copy(view.onFacingPlane(at.x, at.y, centre));
      goal.y = Math.max(0.35, goal.y);
      goal.setX(THREE.MathUtils.clamp(goal.x, -4.5, 4.5)).setZ(THREE.MathUtils.clamp(goal.z, -4.5, 4.5));
      goal.y = Math.min(4, goal.y);
    },
    lift() {
      held = false;
    },
    update(dt, real) {
      open = THREE.MathUtils.clamp(open + (on ? real : -real) / OPEN_TIME, 0, 1);
      strength = open * open * (3 - 2 * open);
      feeding *= Math.exp(-2.2 * real);
      centre.lerp(goal, 1 - Math.exp(-14 * real));
      if (open > 0) lab.warp = warp;
      else if (lab.warp === warp) lab.warp = null;
      if (lab.rewinding || open === 0) {
        fed = false;
        appetite = 0;
        // Out of physics, what has not arrived yet would hang in the air for good.
        if (!lab.rewinding) for (const id of falling.keys()) lab.remove(id);
        falling.clear();
        letGo();
      }
      if (dt === 0 || open === 0) return;
      time += dt;
      recoil -= dt;
      if (fed) appetite = Math.min(MOST_APPETITE, appetite + APPETITE * dt);
      for (const [id, age] of falling) {
        const piece = lab.pieces.get(id);
        if (piece && fall(piece, age + dt, on ? dt : LAST_CALL * dt)) falling.set(id, age + dt);
        else {
          falling.delete(id);
          if (piece) swallow(piece);
        }
      }
      for (const [id, piece] of lab.pieces) {
        if (falling.has(id)) continue;
        if (on && piece.state.shape.volume <= MORSEL && lab.centre(id).distanceTo(centre) < CAPTURE * strength) {
          lab.detach(id);
          audio.expect("gulp", Math.min(1, 3 * piece.state.shape.volume));
          falling.set(id, 0);
        } else draw(piece, dt);
      }
      if (!on) letGo();
      if (strand) stretch(strand, dt);
      else if (recoil <= 0 && strength > 0.8 && on) pinch();
    },
    show(stage) {
      stage.setHole(open > 0 ? { center: vec3(centre), radius: RADIUS * strength, feeding } : null);
      audio.setHole(strength, feeding);
    },
  };
}
