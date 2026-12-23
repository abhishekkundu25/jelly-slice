import * as THREE from "three";
import type { BodyShape, CutPlane, DeformedSurface, MouldId, Vec3 } from "../core/types";
import type { Arena, Command, GameEvent, JellyId, LiquidId, Spot, Toss } from "../game/contract";
import { gravityOf } from "../game/tuning";
import { cutBody, deformSurface } from "../geometry";
import { poseOf, sidesOf, type Side } from "../liquid";
import type { Level } from "../liquid/loose";
import { RemoteLiquids } from "../liquid/remote";
import { stiffnessOf, type Stiffness } from "../physics/material";
import { FLAVOURS, LIQUIDS, type Flavour, type Stage } from "../render";
import { Blade, type Slash, type Target } from "./blade";
import * as feel from "./feel";
import { Flight, type Flyer } from "./flight";
import { hasPocket, shapeOf } from "./moulds";

/** What the arena shows itself on. */
export type Scene = Pick<Stage, "addBody" | "updateBody" | "removeBody" | "setLiquids">;

/** How finely loose liquid is divided, and how much of it there is when its thread is too slow for that. */
const FULL: Level = { scale: 2, pace: 2.1, most: 1600, thin: feel.THIN }, LESS: Level = { ...FULL, most: 800 };
/** It is too slow when liquid is older than so many frames on average, for so many seconds. */
const LATE = 1.7, PATIENCE = 1.5;
/** A frame never counts as longer than this. */
const LONGEST = 1 / 30;
/** Frames of a rehearsal. */
const REHEARSED = 40;
/** Points of a surface that tell the blade where it is. */
const OUTLINE = 600;
/** Seconds between two events about the blade. */
const BLADE_BEAT = 0.05;
/** Milliseconds that the cuts of a frame may take. What does not fit waits for the next one, but one is always made. */
const CUT_TIME = 5;
/** So far beyond the side of the picture a piece is gone. */
const BEYOND = 0.4;

/** A jelly that was tossed, with all of its pieces. */
interface Jelly {
  readonly toss: Toss;
  readonly flavour: Flavour;
  readonly filling: Flavour | null;
  cuts: number;
  pieces: number;
}

interface Piece {
  readonly state: Flyer;
  readonly surface: DeformedSurface;
  readonly jelly: Jelly;
  readonly mould: MouldId;
  /** Of the whole jelly. */
  readonly share: number;
  readonly sides: readonly Side[];
  /** Where it goes to and hangs, if it was tossed without gravity. */
  goal: THREE.Vector3 | null;
}

interface Waiting {
  readonly toss: Toss;
  left: number;
}

/** How much larger something looks than it is, for how near to the eye it is. */
const nearness = (z: number): number => feel.EYE / (feel.EYE - z);
const clamp = (a: number, low: number, high: number): number => Math.min(high, Math.max(low, a));

/** The world with real jelly in it. Needs no page, so tests and other programs can play in it. */
export class JellyArena implements Arena {
  half: Spot = { x: 7, y: 4.5 };
  time = 0;
  readonly pieces = new Map<number, Piece>();
  readonly flight = new Flight();
  readonly blade = new Blade();
  readonly liquids: RemoteLiquids;
  /** Can be set to Infinity, so that nothing depends on how fast the machine is. */
  cutTime = CUT_TIME;
  private readonly jellies = new Map<JellyId, Jelly>();
  private waiting: Waiting[] = [];
  private events: GameEvent[] = [];
  private pace = 1;
  /** Where the pace goes to, and how much it changes in a real second. */
  private goal = { pace: 1, rate: 0 };
  private heavy = true;
  /** Seconds until the blow of the gravity that came back is over. */
  private banged = 0;
  private strokes = 0;
  /** Jellies that the stroke has touched or cut. */
  private readonly touched = new Set<JellyId>();
  private rehearsing = false;
  /** Seconds for which liquid was too late, less those in which it was not. */
  private lateness = 0;
  private bladeBeat = 0;
  private readonly stiffness: Stiffness = { shear: 0, bulk: 0, viscosity: 0, slow: 0 };

  constructor(private readonly scene: Scene, liquids = new RemoteLiquids(LIQUIDS.map(({ id }) => id))) {
    this.liquids = liquids;
    stiffnessOf({ firmness: feel.FIRMNESS, damping: feel.DAMPING, tearStretch: 2 }, this.stiffness);
    liquids.loose.refine(FULL);
    liquids.grain = FULL;
    liquids.onGush = (at, strength) => this.gush(at, strength);
    this.look();
    scene.setLiquids(liquids);
  }

  /** The picture has another size now. */
  resize(half: Spot): void {
    this.half = half;
    this.look();
  }

  private look(): void {
    this.liquids.sky = { ...this.half, drag: this.heavy ? 0 : feel.FLOAT_DRAG };
  }

  do(command: Command): void {
    this.endRehearsal();
    this.obey(command);
  }

  private obey(command: Command): void {
    switch (command.kind) {
      case "toss":
        this.waiting.push({ toss: command.toss, left: command.toss.delay });
        return;
      case "time":
        this.goal = { pace: command.pace, rate: command.over > 0 ? Math.abs(command.pace - this.pace) / command.over : 0 };
        if (command.over <= 0) this.pace = command.pace;
        return;
      case "gravity":
        if (command.on && !this.heavy) this.banged = feel.BANG_TIME;
        this.heavy = command.on;
        if (command.on) for (const piece of this.pieces.values()) piece.goal = null;
        this.look();
        return;
      case "clear":
        for (const id of [...this.pieces.keys()]) this.scene.removeBody(id);
        this.pieces.clear();
        this.jellies.clear();
        this.flight.clear();
        this.liquids.clear();
        this.waiting = [];
        this.banged = 0;
        return;
    }
  }

  /** The piece under a finger, whose middle is nearest to it: where that is, and how far it reaches from there. */
  under({ x, y }: Spot): (Spot & { readonly reach: number }) | null {
    let best: (Spot & { readonly reach: number }) | null = null, least = 1;
    for (const { state: { middle, reach } } of this.pieces.values()) {
      const near = nearness(middle[2]), one = { x: middle[0] * near, y: middle[1] * near, reach: reach * near };
      const far = Math.hypot(one.x - x, one.y - y) / (one.reach + feel.FINGER);
      if (far < least) [best, least] = [one, far];
    }
    return best;
  }

  stroke(phase: "start" | "move" | "end", at: Spot): void {
    this.endRehearsal();
    this.lead(phase, at);
  }

  private lead(phase: "start" | "move" | "end", at: Spot): void {
    const { blade } = this;
    if (phase === "move") return blade.move(at);
    if (phase === "start") {
      this.strokes++;
      this.touched.clear();
      this.bladeBeat = 0;
      blade.start(at);
    } else {
      if (!blade.down) return;
      blade.move(at);
      blade.end();
    }
    this.events.push({ kind: "stroke", time: this.time, stroke: this.strokes, phase, at });
  }

  step(real: number): readonly GameEvent[] {
    return this.rehearsing ? [] : this.advance(real);
  }

  /**
   * Plays a jelly and two cuts that nobody hears of. An engine compiles code when it first runs, so without this the first
   * cut of a game stutters. `draw` is called after some of the steps. The rest is for the thread of the liquid, which
   * takes some frames to wake up, and ends as soon as somebody wants to play.
   */
  async rehearse(draw: () => void): Promise<void> {
    this.rehearsing = true;
    for (let i = 0; i < REHEARSED; i++) {
      this.practise(i);
      if (i % 12 === 3) draw();
    }
    for (let i = 0; this.rehearsing && i < 2 * REHEARSED; i++) {
      await new Promise((done) => setTimeout(done, 10));
      if (this.rehearsing) this.practise(i % REHEARSED);
    }
    this.endRehearsal();
  }

  private practise(i: number): void {
    const toss = { id: 0, mould: "cube", flavour: "lime", size: 1, spin: 0.3, hazard: false, delay: 0 } as const;
    if (i === 0) {
      this.obey({ kind: "clear" });
      this.obey({ kind: "gravity", on: false });
      [-2, 2].forEach((x, id) => this.obey({ kind: "toss", toss: { ...toss, id, liquid: id ? "cherry" : "honey", from: { x, y: -1 }, peak: { x, y: 0 } } }));
    }
    for (const [begin, from, to] of [[8, { x: -5, y: 0 }, { x: 5, y: 0.2 }], [22, { x: 5, y: 1 }, { x: -5, y: -1 }]] as const) {
      if (i === begin) this.lead("start", from);
      if (i > begin && i <= begin + 3) this.lead(i === begin + 3 ? "end" : "move", { x: from.x + ((to.x - from.x) * (i - begin)) / 3, y: from.y + ((to.y - from.y) * (i - begin)) / 3 });
    }
    this.advance(1 / 60);
  }

  private endRehearsal(): void {
    if (!this.rehearsing) return;
    this.rehearsing = false;
    this.obey({ kind: "clear" });
    this.obey({ kind: "gravity", on: true });
    this.lead("end", this.blade.at);
    Object.assign(this, { time: 0, strokes: 0, banged: 0, lateness: 0 });
    this.events = [];
  }

  private advance(real: number): readonly GameEvent[] {
    const wait = clamp(real, 0, LONGEST), { goal, blade } = this;
    this.pace += clamp(goal.pace - this.pace, -goal.rate * wait, goal.rate * wait);
    const dt = wait * this.pace;
    if (wait > 0 && blade.active) {
      const start = performance.now();
      let made = 0;
      const mayGoOn = () => {
        // Another one takes about as long as those before it.
        const spent = performance.now() - start;
        return made++ === 0 || (spent * made) / (made - 1) < this.cutTime;
      };
      blade.sweep(wait, Array.from(this.pieces.values(), (piece) => this.targetOf(piece, dt)), {
        cut: (slash) => this.cut(slash, dt), touch: (id, at, speed) => this.touch(id, at, speed), mayGoOn,
      });
      this.tellBlade(wait);
    }
    if (dt > 0) this.move(dt);
    return this.events.splice(0);
  }

  private move(dt: number): void {
    this.time += dt;
    const { flight, pieces, liquids } = this, hit = this.heavy && this.banged === feel.BANG_TIME;
    this.launch(dt);
    const fall = this.heavy ? gravityOf(this.half) * (this.banged > 0 ? feel.BANG_WEIGHT : 1) : 0;
    for (const { state, goal } of pieces.values()) {
      // What flies farther away falls as fast as it seems to fall in the plane of the blade.
      state.fall = fall / nearness(state.middle[2]);
      state.drag = this.heavy || goal ? 0 : feel.FLOAT_DRAG;
      if (hit) flight.push(state, (_x, _y, _z, v, i) => (v[i + 1]! -= feel.BANG));
      if (goal) this.leadTo(goal, state);
      else if (!this.heavy) this.keepIn(state, dt);
    }
    this.banged = Math.max(0, this.banged - dt);
    const steps = Math.max(1, Math.ceil(dt / feel.STEP - 1e-6));
    flight.step(steps, dt / steps, this.stiffness);
    for (const piece of [...pieces.values()]) {
      if (this.isGone(piece)) this.lose(piece);
      else {
        deformSurface(piece.state.shape, piece.state.position, piece.surface);
        this.scene.updateBody(piece.state.id);
      }
    }
    liquids.step(dt, pieces.values(), hit ? fall + feel.BANG / dt : fall);
    liquids.flush(pieces.values());
    if (liquids.lag === 0 || liquids.grain === LESS) return;
    // Then it stays so. A change to and fro would show.
    this.lateness = Math.max(0, this.lateness + dt * Math.sign(liquids.lag / dt - LATE));
    if (this.lateness > PATIENCE) liquids.grain = LESS;
  }

  /** Without gravity nothing leaves the picture. */
  private keepIn(state: Flyer, dt: number): void {
    const { middle: [x, y, z] } = state, near = nearness(z), room = (half: number) => Math.max(0.3, half / near - (1 - feel.FLOAT_OUT) * state.reach);
    const out = (at: number, half: number) => at - clamp(at, -room(half), room(half));
    const px = -out(x, this.half.x) * feel.FLOAT_RIM * dt, py = -out(y, this.half.y) * feel.FLOAT_RIM * dt;
    if (px !== 0 || py !== 0) this.flight.push(state, (_x, _y, _z, v, i) => ((v[i]! += px), (v[i + 1]! += py)));
  }

  /** Turns the way of a jelly as a whole towards the place where it is to hang. */
  private leadTo(goal: THREE.Vector3, state: Flyer): void {
    const { middle, drift } = state, [x, y, z] = goal.toArray().map((a, k) => (a - middle[k]!) * feel.FLOAT_HOME - drift[k]!) as [number, number, number];
    this.flight.push(state, (_x, _y, _z, v, i) => ((v[i]! += x), (v[i + 1]! += y), (v[i + 2]! += z)));
  }

  private isGone({ state: { middle: [x, y, z], drift: [vx, vy], reach } }: Piece): boolean {
    const near = nearness(z);
    if (this.heavy && vy < 0 && (y + reach) * near < -this.half.y) return true;
    return vx * x > 0 && (Math.abs(x) - reach) * near > this.half.x + BEYOND;
  }

  private lose({ state: { id }, jelly }: Piece): void {
    this.liquids.remove(id);
    this.flight.remove(id);
    this.scene.removeBody(id);
    this.pieces.delete(id);
    if (--jelly.pieces > 0) return;
    this.jellies.delete(jelly.toss.id);
    this.events.push({ kind: "lost", time: this.time, id: jelly.toss.id, wasCut: jelly.cuts > 0, hazard: jelly.toss.hazard });
  }

  /** Tosses what has waited long enough. */
  private launch(dt: number): void {
    for (const one of this.waiting) one.left -= dt;
    const due = this.waiting.filter(({ left }) => left <= 1e-9);
    if (due.length === 0) return;
    this.waiting = this.waiting.filter((one) => !due.includes(one) || !this.toss(one.toss));
  }

  /** Returns whether there was room for it. */
  private toss(toss: Toss): boolean {
    const { id, mould, from, peak, spin, hazard } = toss, random = randomOf(id), z = this.freeLayer();
    // From the eye all of it is as if it flew in the plane of the blade.
    const scale = 1 / nearness(z), size = toss.size * scale;
    const filling = hasPocket(mould) ? (LIQUIDS.find((liquid) => liquid.id === toss.liquid) ?? null) : null, shape = shapeOf(mould, filling !== null);
    const start = new THREE.Vector3(from.x * scale, from.y * scale, z), way = new THREE.Vector3(peak.x * scale, peak.y * scale, z).sub(start);
    const velocity = this.throwFor(way, scale), along = velocity.clone().normalize();
    // A little from above, and never the same.
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35 + 0.5 * random(), 6.3 * random(), 0.5 * random() - 0.25));
    const round = 6.3 * random(), axis = new THREE.Vector3(Math.cos(round) * Math.sin(feel.SPIN_LEAN), Math.sin(round) * Math.sin(feel.SPIN_LEAN), Math.cos(feel.SPIN_LEAN));
    axis.multiplyScalar(2 * Math.PI * spin);
    const p = new THREE.Vector3(), speed = new THREE.Vector3(), stretch = hazard ? 0 : feel.TOSS_STRETCH;
    const state = this.flight.add(shape, size, (rest, x, v, at) => {
      p.fromArray(rest).multiplyScalar(size).applyQuaternion(turn);
      speed.crossVectors(axis, p).add(velocity).addScaledVector(along, stretch * p.dot(along));
      p.add(start).toArray(x, at);
      speed.toArray(v, at);
    });
    if (!state) return false;
    if (hazard) state.firm = feel.HARD;
    const jelly: Jelly = { toss, flavour: FLAVOURS.find((flavour) => flavour.id === toss.flavour) ?? FLAVOURS[0]!, filling, cuts: 0, pieces: 1 };
    this.jellies.set(id, jelly);
    if (filling) this.liquids.fill(state, mould, filling.id);
    this.show({ state, surface: surfaceFor(shape), jelly, mould, share: 1, sides: [], goal: this.heavy ? null : new THREE.Vector3(peak.x * scale, peak.y * scale, z) });
    this.events.push({ kind: "tossed", time: this.time, id, at: from, size: toss.size, hazard });
    return true;
  }

  /** The speed with which something gets to the top of its way after so far, or hangs there without gravity. */
  private throwFor(way: THREE.Vector3, scale: number): THREE.Vector3 {
    if (!this.heavy) return way.multiplyScalar(feel.FLOAT_HOME);
    const gravity = gravityOf(this.half) * scale, up = Math.sqrt(2 * gravity * Math.max(0.01, way.y));
    return new THREE.Vector3((way.x * gravity) / up, up, 0);
  }

  /** The depth at which the fewest others fly. */
  private freeLayer(): number {
    const crowd = feel.LAYERS.map((z) => [...this.pieces.values()].reduce((sum, { state: { middle }, share }) => sum + share * Math.max(0, 1 - Math.abs(middle[2] - z)), 0));
    return feel.LAYERS[crowd.indexOf(Math.min(...crowd))]!;
  }

  private show(piece: Piece): void {
    const { state, surface, jelly: { flavour, filling }, mould } = piece;
    deformSurface(state.shape, state.position, surface);
    this.scene.addBody(state.id, state.shape, surface, { flavour, filling: this.liquids.has(state.id) ? filling : null, clear: filling !== null, mould, hazard: piece.jelly.toss.hazard });
    this.pieces.set(state.id, piece);
  }

  /** `dt` is that of the step that comes, in which the piece goes on. */
  private targetOf({ state: { id, middle: [mx, my, mz], drift: [vx, vy], reach }, surface: { position: p }, jelly: { toss: { hazard } } }: Piece, dt: number): Target {
    const near = nearness(mz), part = hazard ? feel.HAZARD_SIZE : 1, x = mx * near, y = my * near;
    let known: Float32Array | null = null;
    return {
      id, x, y, dx: vx * near * dt, dy: vy * near * dt, reach: reach * near * part, shy: hazard,
      outline() {
        if (known) return known;
        const stride = 3 * Math.max(1, Math.floor(p.length / 3 / OUTLINE)), count = Math.ceil(p.length / stride);
        known = new Float32Array(2 * count);
        for (let i = 0, k = 0; i < p.length; i += stride) {
          const scale = nearness(p[i + 2]!);
          known[k++] = part * (p[i]! * scale - x);
          known[k++] = part * (p[i + 1]! * scale - y);
        }
        return known;
      },
    };
  }

  private cut({ id, from, to, aside, speed }: Slash, dt: number): readonly Target[] | null {
    const piece = this.pieces.get(id)!, { state, jelly, share, mould } = piece, { toss, filling } = jelly;
    const full = this.pieces.size >= feel.MOST_PIECES;
    // Of a hazard only the first cut counts.
    if (share < (toss.hazard ? 1 : full ? feel.LARGE : feel.SMALLEST)) return null;
    // The plane goes through the eye, so that the cut is where the blade seems to be.
    const eye = new THREE.Vector3(0, 0, feel.EYE), a = new THREE.Vector3(from.x, from.y, 0), b = new THREE.Vector3(to.x, to.y, 0);
    const normal = a.clone().sub(eye).cross(b.clone().sub(eye)).normalize(), along = b.clone().sub(a).normalize();
    const plane: CutPlane = { origin: [a.x, a.y, 0], normal: normal.toArray() as unknown as Vec3, roughness: 0, seed: 1 };
    const result = cutBody(state, plane);
    if (!result || result.pieces.length < 2) return null;
    // What has run out before does not come out of this cut.
    const liquid = filling && this.liquids.volumeIn(id) > 0 ? (filling.id as LiquidId) : null;
    const whole = poseOf(state), states = this.flight.split(id, result);
    if (!states) return null;
    const sides = sidesOf(whole, plane, states.map(poseOf));
    const spills = this.liquids.split(id, whole, states, sides) && liquid !== null;
    this.scene.removeBody(id);
    this.pieces.delete(id);

    const parts: [number, number] = [0, 0], shares = states.map(({ shape }) => (share * shape.volume) / state.shape.volume);
    result.pieces.forEach(({ side }, i) => (parts[side > 0 ? 0 : 1] += shares[i]!));
    jelly.cuts++;
    this.touched.add(toss.id);
    jelly.pieces += states.length - 1;
    const made = states.map((part, i): Piece => {
      const { side } = result.pieces[i]!;
      // The lighter side goes farther.
      this.kick(part, plane, along, side * (feel.PART + feel.PART_BY_SPEED * speed) * 2 * (1 - parts[side > 0 ? 0 : 1] / share), side, speed);
      const one: Piece = { state: part, surface: surfaceFor(part.shape), jelly, mould, share: shares[i]!, sides: [...piece.sides, sides[i]!], goal: null };
      this.show(one);
      return one;
    });
    const nick = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, at = { x: nick.x - aside.x, y: nick.y - aside.y };
    const { time, strokes: stroke } = this;
    this.events.push(
      { kind: "cut", time, id: toss.id, stroke, at, speed, whole: share, parts, depth: jelly.cuts, liquid, flavour: toss.flavour, hazard: toss.hazard, spills, nick },
      { kind: "splash", time, at: to, liquid, strength: clamp((share * toss.size ** 2 * speed) / feel.BLADE_FASTEST, 0, 1) },
    );
    return made.map((one) => this.targetOf(one, dt));
  }

  /** Tells of the first time that a stroke comes over a jelly, if it has not cut that yet. */
  private touch(id: number, at: Spot, speed: number): void {
    const { toss } = this.pieces.get(id)!.jelly;
    if (this.touched.has(toss.id)) return;
    this.touched.add(toss.id);
    this.events.push({ kind: "touch", time: this.time, id: toss.id, at, speed });
  }

  /** Drives a part away from the cut and along with the blade, what is near the cut most of all. */
  private kick(part: Flyer, { origin, normal }: CutPlane, along: THREE.Vector3, away: number, side: number, speed: number): void {
    const [ox, oy, oz] = origin, [nx, ny, nz] = normal, sweep = feel.SWEEP * speed, deep = feel.RIPPLE_DEPTH * part.size;
    this.flight.push(part, (x, y, z, v, i) => {
      const near = Math.exp(-Math.abs((x - ox) * nx + (y - oy) * ny + (z - oz) * nz) / deep);
      const out = away + side * feel.RIPPLE * near, drawn = sweep * (1 + near);
      v[i]! += nx * out + along.x * drawn;
      v[i + 1]! += ny * out + along.y * drawn + (this.heavy ? feel.LIFT : 0);
      v[i + 2]! += nz * out;
    });
  }

  private tellBlade(real: number): void {
    const { blade } = this;
    this.bladeBeat -= real;
    if (this.bladeBeat > 0 || !blade.down) return;
    this.bladeBeat = BLADE_BEAT;
    this.events.push({ kind: "blade", time: this.time, at: blade.at, speed: blade.speed });
  }

  private gush({ x, y, z }: THREE.Vector3, strength: number): void {
    const near = nearness(z), at = { x: x * near, y: y * near };
    let least = Infinity, liquid: LiquidId | null = null;
    for (const { state: { middle: [mx, my] }, jelly: { filling } } of this.pieces.values()) {
      const far = Math.hypot(mx - x, my - y);
      if (filling && far < least) (least = far), (liquid = filling.id as LiquidId);
    }
    if (liquid) this.events.push({ kind: "gush", time: this.time, at, liquid, strength });
  }
}

function surfaceFor({ surface: { rest: { length } } }: BodyShape): DeformedSurface {
  return { position: new Float32Array(length), normal: new Float32Array(length) };
}

/** Numbers from 0 to 1 that are the same for the same jelly. */
function randomOf(seed: number): () => number {
  let state = (Math.abs(Math.trunc(seed)) * 7919 + 17) % 2147483647 || 1;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  next();
  return next;
}
