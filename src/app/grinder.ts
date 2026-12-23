import * as THREE from "three";
import { GRINDER } from "../core/grinder";
import type { BodyShape, CutPlane, ToolCollider, Vec3 } from "../core/types";
import { createNugget } from "../geometry";
import type { Gadget } from "./gadget";
import { type Piece, vec3 } from "./lab";
import type { Bench } from "./tool";

const { mouth, throat, body, chute, place } = GRINDER;
const [X, , Z] = place;
const ARRIVE_TIME = 0.5;

/** The rollers cut the jelly here, a slab at a time. */
const LINE = 1.42;
const SLAB = 0.14;
const CUT_INTERVAL = 0.3;
/** A cut that is due within so many seconds may come in the next frame. */
const SOON = 0.04;
/** The teeth first rip larger pieces apart from top to bottom, since a whole jelly is wider than the throat. */
const CHUNK = 0.7;
/** Pieces up to this volume go through whole. */
const CRUMB = 0.22;

/** The rollers take hold of jelly from this height down, within this radius, and pull it through at this speed. */
const REACH = 1.6, GRIP = 0.55;
const FEED = 0.8;
/** Speed of a slab between the rollers, which squeeze it flat at this rate. It is ground once it is below DEPTH. */
const SINK = 1.1, SQUEEZE = 7;
const DEPTH = 1.1;
/** Extra weight of jelly in the funnel, and how much is added for every second in which nothing is ground. */
const PRESS = 150, IMPATIENCE = 60;
/** Seconds after which even a large piece goes through whole when it cannot be ripped. */
const PATIENCE = 1.5;
/** Speed at which jelly in the way is moved aside when the machine appears. */
const CLEAR_SPEED = 3.5;
/** The teeth shake the jelly near the rollers with this acceleration. */
const TREMBLE = 260, TEETH = 9;

const NUGGET = 0.31;
const PLOP_INTERVAL = 0.07;
/** Speed at which the cubes leave the chute, how much they differ, and how fast they tumble. */
const SPIT_SPEED = 5, SCATTER = 3, TUMBLE = 14;
/** Pieces kept free for the cuts of the jelly in the funnel. */
const SPARE = 4;

/** Ground jelly on its way to the chute. */
interface Pulp {
  readonly from: Pick<Piece, "jelly" | "flavour" | "clear" | "mould" | "size">;
  volume: number;
}

function slab(center: Vec3, axisX: THREE.Vector3, axisY: THREE.Vector3, halfExtents: Vec3): ToolCollider {
  const axisZ = new THREE.Vector3().crossVectors(axisX, axisY);
  return { type: "slab", center, velocity: [0, 0, 0], axisX: vec3(axisX), axisY: vec3(axisY), axisZ: vec3(axisZ), halfExtents };
}

function box(low: Vec3, high: Vec3): ToolCollider {
  const center: Vec3 = [X + (low[0] + high[0]) / 2, (low[1] + high[1]) / 2, Z + (low[2] + high[2]) / 2];
  const half: Vec3 = [(high[0] - low[0]) / 2, (high[1] - low[1]) / 2, (high[2] - low[2]) / 2];
  return slab(center, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), half);
}

function build(): ToolCollider[] {
  const up = new THREE.Vector3(0, 1, 0);
  const thick = 0.16;
  const slope = new THREE.Vector2(mouth.half - throat.half, mouth.y - throat.y);
  const funnel = [0, 1, 2, 3].map((side) => {
    const outward = new THREE.Vector3(1, 0, 0).applyAxisAngle(up, (side * Math.PI) / 2);
    const along = outward.clone().multiplyScalar(slope.x).addScaledVector(up, slope.y).normalize();
    const inward = outward.clone().multiplyScalar(-slope.y).addScaledVector(up, slope.x).normalize();
    const center = outward.clone().multiplyScalar((mouth.half + throat.half) / 2).add(new THREE.Vector3(X, (mouth.y + throat.y) / 2, Z));
    return slab(vec3(center.addScaledVector(inward, -thick)), along, inward, [slope.length() / 2, thick, mouth.half]);
  });
  const inner = throat.half, outer = body.half;
  const lintel = chute.y + chute.halfHeight;
  const fall = new THREE.Vector3(0, -0.3, 1).normalize();
  return [
    ...funnel,
    box([-outer, 0, -outer], [-inner, throat.y, outer]),
    box([inner, 0, -outer], [outer, throat.y, outer]),
    box([-outer, 0, -outer], [outer, throat.y, -inner]),
    box([-outer, lintel, inner], [outer, throat.y, outer]),
    slab([X, 0.06, Z + 0.5], new THREE.Vector3(1, 0, 0), new THREE.Vector3().crossVectors(fall, new THREE.Vector3(1, 0, 0)), [inner, 0.06, 0.5]),
  ];
}

/** Between the rollers. */
const SLICE: CutPlane = { origin: [X, LINE, Z], normal: [0, 1, 0], roughness: 0, seed: 1 };

const goesWhole = (volume: number, { min, max }: THREE.Box3) => max.y < LINE + 0.1 || (volume < CRUMB && min.y < LINE - 0.05);

/** Half the inner width of the machine at a height. */
function halfWidth(y: number): number {
  const width = THREE.MathUtils.mapLinear(y, throat.y, mouth.y, throat.half, mouth.half);
  return THREE.MathUtils.clamp(width, throat.half, mouth.half);
}

/** A machine that grinds the jelly in its funnel and drops it out at the front in little cubes. */
export function createGrinder({ lab, view, stage, audio }: Bench): Gadget {
  const parts = build();
  const nugget: BodyShape = createNugget(NUGGET);
  let on = false;
  let presence = 0;
  let turn = 0;
  let load = 0;
  let nextCut = 0;
  let nextPlop = 0;
  /** The hold of the rollers on the lowest jelly in the funnel. */
  let hold: { readonly id: number; readonly grab: number; readonly at: [number, number, number] } | null = null;
  /** Slabs on their way between the rollers. */
  const sinking = new Set<number>();
  /** Seconds since the rollers last cut anything off the jelly in the funnel. */
  let idle = 0;
  let pulp: Pulp[] = [];
  /** Share of a cube that is due. */
  let credit = 0;
  let colliders: readonly ToolCollider[] = [];
  let resets = lab.resets;

  function bounds({ state: { position } }: Piece): THREE.Box3 {
    return new THREE.Box3().setFromArray(position);
  }

  /** The jelly in the funnel or above it. */
  function fed(): Piece[] {
    return [...lab.pieces.values()].filter((piece) => {
      if (piece.state.shape === nugget || sinking.has(piece.state.id)) return false;
      const { x, y, z } = lab.centre(piece.state.id);
      return y > 0.4 && Math.max(Math.abs(x - X), Math.abs(z - Z)) < halfWidth(y);
    });
  }

  /** Presses jelly down the funnel, and shakes what touches the rollers. */
  function weigh({ state: { position: x, velocity: v } }: Piece, dt: number): void {
    const weight = (PRESS + IMPATIENCE * idle) * dt;
    for (let i = 0; i < x.length; i += 3) {
      const dx = x[i]! - X, y = x[i + 1]!, dz = x[i + 2]! - Z;
      if (y > mouth.y + 0.2 || Math.max(Math.abs(dx), Math.abs(dz)) > mouth.half) continue;
      const near = 1 - THREE.MathUtils.smoothstep(y, LINE, LINE + 0.6);
      const tooth = near * TREMBLE * dt;
      v[i]! += tooth * Math.sin(TEETH * turn + 5 * dz) * Math.sign(dx);
      v[i + 1]! += tooth * Math.sin(TEETH * turn + 5 * dz + 2 * dx) - weight;
      v[i + 2]! += tooth * Math.cos(TEETH * turn + 4 * dx);
    }
  }

  function letGo(): void {
    if (hold) lab.physics.releaseGrab(hold.grab);
    hold = null;
  }

  /** Draws the jelly that reaches lowest down between the rollers. */
  function pull(piece: Piece, low: number, dt: number): void {
    const { id } = piece.state;
    if (hold?.id !== id) {
      letGo();
      const at: [number, number, number] = [X, Math.max(low, LINE - SLAB), Z];
      hold = { id, grab: lab.physics.grab(id, at, GRIP), at };
    }
    hold.at[1] = Math.max(LINE - 0.6, hold.at[1] - FEED * dt);
    lab.physics.moveGrab(hold.grab, hold.at);
  }

  /** Leaves a slab to the rollers alone. */
  function take({ state: { id } }: Piece): void {
    if (hold?.id === id) letGo();
    lab.burst(id, 1, 0.4);
    lab.detach(id);
    sinking.add(id);
    idle = 0;
  }

  /** Moves a slab down between the rollers. Returns whether any of it is still in sight. */
  function sink({ state: { position: x } }: Piece, dt: number): boolean {
    const flat = Math.exp(-SQUEEZE * dt);
    let high = -Infinity;
    for (let i = 0; i < x.length; i += 3) {
      x[i + 1]! -= SINK * dt;
      const room = halfWidth(x[i + 1]!);
      x[i] = X + THREE.MathUtils.clamp(flat * (x[i]! - X), -room, room);
      x[i + 2] = Z + THREE.MathUtils.clamp(x[i + 2]! - Z, -room, room);
      high = Math.max(high, x[i + 1]!);
    }
    return high > DEPTH;
  }

  function grind(piece: Piece): void {
    const { id, shape } = piece.state;
    pulp.push({ from: { jelly: piece.jelly, flavour: piece.flavour, clear: piece.clear, mould: piece.mould, size: piece.size / shape.volume }, volume: shape.volume });
    lab.remove(id);
    sinking.delete(id);
  }

  const drawSeed = () => Math.floor(Math.random() * 1e6);
  /** Of the next rip. */
  let seed = drawSeed();

  function ripPlane(box: THREE.Box3): CutPlane {
    const { x, z } = box.getSize(new THREE.Vector3());
    return { origin: vec3(box.getCenter(new THREE.Vector3())), normal: x > z ? [1, 0, 0] : [0, 0, 1], roughness: 0.06, seed };
  }

  /** Rips a large piece in two, from top to bottom. */
  function rip(piece: Piece, box: THREE.Box3): boolean {
    const origin = box.getCenter(new THREE.Vector3());
    const parts = lab.cut(piece.state.id, ripPlane(box), false);
    seed = drawSeed();
    if (parts.length === 0) return false;
    audio.tear(0.5 * piece.size, view.pan(origin));
    stage.splash([origin.x, box.max.y, origin.z], [0, 1, 0], 0.3, piece.flavour);
    return true;
  }

  /** Cuts off what is between the rollers. */
  function slice(piece: Piece): boolean {
    const parts = lab.cut(piece.state.id, SLICE, false);
    for (const part of parts) if (lab.centre(part.state.id).y < LINE) take(part);
    return parts.length > 0;
  }

  /** Lets cubes out as long as there is room for them, spread over all the jelly that is still to come. */
  function deliver(waiting: number, others: number): void {
    const cube = nugget.volume;
    const ground = pulp.reduce((sum, { volume }) => sum + volume, 0);
    const at: Vec3 = [X + 0.4 * (Math.random() - 0.5), chute.y - NUGGET / 2, Z + 0.35];
    if (nextPlop > 0 || ground < cube || !isClear(at)) return;
    nextPlop = PLOP_INTERVAL;
    const { from } = pulp[0]!;
    for (let missing = cube; missing > 0 && pulp.length > 0; ) {
      const first = pulp[0]!;
      const used = Math.min(missing, first.volume);
      missing -= used;
      first.volume -= used;
      if (first.volume === 0) pulp.shift();
    }
    const out = new THREE.Vector3(X, chute.y, Z + chute.z);
    stage.splash(vec3(out), [0, 0.2, 1], 0.12, from.flavour);
    const room = Math.max(0, lab.maxPieces - SPARE - others);
    credit += Math.min(1, (room * cube) / (ground + waiting));
    if (credit < 1) return;
    credit -= 1;
    const some = (most: number) => most * (Math.random() - 0.5);
    const made = lab.add(nugget, { ...from, size: from.size * cube }, at, [some(SCATTER), 1, SPIT_SPEED + some(SCATTER)]);
    if (!made) return;
    tumble(made, new THREE.Vector3(TUMBLE * Math.random(), some(TUMBLE), some(TUMBLE)));
    audio.plop(view.pan(out));
  }

  function tumble({ state: { id, position, velocity } }: Piece, spin: THREE.Vector3): void {
    const middle = lab.centre(id), arm = new THREE.Vector3(), speed = new THREE.Vector3();
    for (let i = 0; i < position.length; i += 3) {
      arm.fromArray(position, i).sub(middle);
      speed.fromArray(velocity, i).add(arm.cross(spin).negate()).toArray(velocity, i);
    }
  }

  function isClear([x, y, z]: Vec3): boolean {
    const spot = new THREE.Vector3(x, y + NUGGET / 2, z);
    return [...lab.pieces.values()].every((p) => p.state.shape !== nugget || lab.centre(p.state.id).distanceTo(spot) > 0.9 * NUGGET);
  }

  /** Rolls the cubes in the chute out of it. */
  function eject(dt: number): void {
    for (const { state } of lab.pieces.values()) {
      if (state.shape !== nugget) continue;
      const { x, y, z } = lab.centre(state.id);
      if (Math.abs(x - X) > throat.half || y > 1 || Math.abs(z - Z) > 1) continue;
      const missing = SPIT_SPEED - lab.velocity(state.id).z;
      if (missing > 0) lab.push(state.id, new THREE.Vector3(0, 0, missing * (1 - Math.exp(-25 * dt))));
    }
  }

  /** Lifts jelly aside that lies where the machine is about to stand. Returns whether the place is free. */
  function makeRoom(dt: number): boolean {
    const site = new THREE.Box3(new THREE.Vector3(X - body.half, 0, Z - body.half), new THREE.Vector3(X + body.half, throat.y, Z + body.half));
    const inTheWay = (piece: Piece) => {
      const x = piece.state.position;
      const node = new THREE.Vector3();
      for (let i = 0; i < x.length; i += 3) if (site.containsPoint(node.fromArray(x, i))) return true;
      return false;
    };
    if (hold) {
      const piece = lab.pieces.get(hold.id);
      if (piece && inTheWay(piece)) {
        hold.at[0] += CLEAR_SPEED * dt;
        hold.at[1] = Math.min(hold.at[1] + CLEAR_SPEED * dt, 0.7 + bounds(piece).getSize(new THREE.Vector3()).y / 2);
        lab.physics.moveGrab(hold.grab, hold.at);
        return false;
      }
      letGo();
    }
    const piece = [...lab.pieces.values()].find(inTheWay);
    if (!piece) return true;
    const { id } = piece.state;
    const at = lab.centre(id).toArray();
    hold = { id, grab: lab.physics.grab(id, at, 1.2), at };
    return false;
  }

  return {
    get on() {
      return on;
    },
    set on(value) {
      on = value;
    },
    get present() {
      return presence > 0;
    },
    get colliders() {
      return colliders;
    },
    press: () => false,
    drag() {},
    lift() {},
    update(dt, real) {
      if (presence === 0 && !on) return;
      presence = THREE.MathUtils.clamp(presence + (on ? real : -real) / ARRIVE_TIME, 0, 1);
      if (lab.rewinding || !on || resets !== lab.resets) {
        resets = lab.resets;
        if (!lab.rewinding) for (const id of sinking) lab.remove(id);
        sinking.clear();
        letGo();
        pulp = [];
        credit = load = 0;
      }
      if (dt === 0) return;
      if (presence < 1) {
        if (!on) colliders = [];
        else makeRoom(dt);
        return;
      }
      if (colliders.length === 0 && makeRoom(dt)) colliders = parts;
      if (colliders.length === 0) return;

      nextCut -= dt;
      nextPlop -= dt;
      let waiting = 0;
      for (const id of sinking) {
        const slab = lab.pieces.get(id);
        if (!slab) sinking.delete(id);
        else if (sink(slab, dt)) waiting += slab.state.shape.volume;
        else grind(slab);
      }
      let lowest: Piece | null = null;
      let box = new THREE.Box3();
      box.min.y = REACH;
      const queue = fed();
      for (const piece of queue) {
        const { volume } = piece.state.shape;
        const around = bounds(piece);
        waiting += volume;
        if (goesWhole(volume, around)) take(piece);
        else {
          weigh(piece, dt);
          if (around.min.y >= box.min.y) continue;
          box = around;
          lowest = piece;
        }
      }
      if (lowest) pull(lowest, box.min.y, dt);
      else letGo();
      if (lowest && nextCut <= 0) {
        const { volume } = lowest.state.shape;
        const large = volume > CHUNK;
        if (large || box.min.y < LINE - SLAB) {
          const done = large ? rip(lowest, box) : slice(lowest);
          // Jelly too crumpled to be cut goes through whole.
          if (!done && (!large || idle > PATIENCE)) take(lowest);
          nextCut = CUT_INTERVAL;
        }
      }
      const gripped = lowest !== null || sinking.size > 0;
      idle = lowest ? idle + dt : 0;
      load += ((gripped ? 1 : 0) - load) * (1 - Math.exp(-6 * dt));
      turn += (2 + 2.5 * load) * dt;
      // A cube that the heap outside keeps in the chute may come to rest there.
      if (nextPlop > -0.5) eject(dt);
      deliver(waiting, lab.pieces.size - sinking.size - queue.length);
    },
    expect() {
      if (colliders.length === 0 || nextCut > SOON) return;
      let next: Piece | null = null;
      let box = new THREE.Box3();
      box.min.y = REACH;
      for (const piece of fed()) {
        const around = bounds(piece);
        if (goesWhole(piece.state.shape.volume, around) || around.min.y >= box.min.y) continue;
        box = around;
        next = piece;
      }
      if (!next) return;
      const large = next.state.shape.volume > CHUNK;
      if (large) audio.expect("tear", 0.5 * next.size);
      if (large || box.min.y < LINE - SLAB) lab.expectCut(next.state.id, large ? ripPlane(box) : SLICE);
    },
    show(stage) {
      stage.setGrinder(presence > 0 ? { position: place, turn, load, presence } : null);
      audio.setGrinder(presence, load);
    },
  };
}
