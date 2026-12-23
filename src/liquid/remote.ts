import * as THREE from "three";
import type { BodyState, MouldId } from "../core/types";
import { Liquids, placeOf, poseOf, reachOf, type Body, type Figure, type Held, type LiquidShot, type Place, type Portion } from ".";
import { levelAir } from "./air";
import type { Grid } from "./inside";
import type { Jelly } from "./mesher";
import { airOf, HELLO, levelOf, pack, type Answer, type Mail, type Mesh, type Order, type SentPocket } from "./messages";
import type { Pocket, Pose } from "./pocket";
import type { Level } from "./loose";
import { PUDDLE_TILE, type Chart, type Puddle, type PuddleShot } from "./puddle";
import type { Thermostat } from "./thermostat";

/** So much mail may be unanswered. The worker never waits then, and what it has to do does not pile up either. */
const UNANSWERED = 2;
/** Frames without an answer after which nobody waits for one any more. */
const PATIENCE = 120;
/** The longest step. Liquid gets slower when the worker is later than that, as it does when a frame takes longer. */
const LONGEST = 1 / 30;
/** A picture is never moved farther than this many seconds. */
const FARTHEST = 1 / 20;
/** Cuts that are remembered for liquid that still clings to the whole. */
const MOST_HEIRS = 64;
/** Blocks that are kept for the surfaces of the jelly. */
const SPARE = 3;

/** A line to a keeper on another thread. It says `HELLO` when it is ready. */
export interface Line {
  send(mail: Mail, transfer: ArrayBuffer[]): void;
  onAnswer: ((answer: Answer | typeof HELLO) => void) | null;
  onEnd: (() => void) | null;
  close(): void;
}

/** Starts the worker. Returns null where there are none. */
export function openLine(names: readonly string[], isTouched: boolean): Line | null {
  if (typeof Worker === "undefined") return null;
  try {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const line: Line = { send: (mail, transfer) => worker.postMessage(mail, transfer), onAnswer: null, onEnd: null, close: () => worker.terminate() };
    worker.onmessage = ({ data }) => line.onAnswer?.(data);
    worker.onerror = () => line.onEnd?.();
    worker.postMessage({ names, isTouched });
    return line;
  } catch {
    return null;
  }
}

/** The surface of loose liquid as it was a moment ago, and how to bring it to where it is now. */
export interface Film {
  readonly mesh: Mesh;
  /** Seconds since then. */
  readonly ahead: number;
  /** Three rows of four for each of `mesh.pieces`: how far that has taken a place in the world with it. */
  readonly moves: Float32Array;
}

/** Where everything was when a mail was sent. */
interface Moment {
  readonly clock: number;
  readonly poses: ReadonlyMap<number, Pose>;
}

type Step = { readonly kind: "step"; dt: number; gravity: number; figures: readonly Figure[] };
type Load = { readonly kind: "load"; readonly shot: LiquidShot | number; readonly places: readonly Place[] };
/** Orders for the next mail. What the worker already knows is only sorted out when that goes. */
type Waiting = Exclude<Order, { kind: "step" | "load" }> | Step | Load;

/** A snapshot that the worker has yet to send. Then it gets its true content. */
interface Ticket extends LiquidShot {
  ticket?: number;
}
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const EMPTY: Mesh = { vertices: 0, indices: 0, block: new ArrayBuffer(0), kind: 0, pieces: [] };

/**
 * All liquid, of which the loose part lives on another thread. As long as nothing is cut open, all of it is here, as in
 * `Liquids`. The first cut hands everything over to the worker, and from then on only closed pockets go on here as well,
 * so that their level is never late. An answer is read when the frame is over, so the picture shows loose liquid as it was
 * a frame ago, but where it has got to since: with the jelly it touches, and else by its own speed.
 *
 * Without a worker, or when it falls silent, everything goes on here.
 */
export class RemoteLiquids extends Liquids {
  private line: Line | null = null;
  private opened = false;
  private isReady = false;
  /** Whether the worker has the liquid. */
  private away = false;

  private queue: Waiting[] = [];
  private lastNumber = 0;
  private answered = 0;
  /** The mail from which on answers count, those before are about something else. */
  private since = 0;
  /** The last one in which something was new. */
  private stirred = 0;
  private silence = 0;
  /** Seconds of all steps so far. */
  private clock = 0;
  private readonly moments = new Map<number, Moment>();
  private poses = new Map<number, Pose>();
  private lastGravity = NaN;
  private isWarm = false;

  /** What the worker knows of the pieces: their moulds and their surfaces as they are now. */
  private readonly known = new Set<number>();
  private readonly seen = new Set<number>();
  /** Pieces that have moved since the last step that was sent. */
  private readonly moved = new Set<number>();
  private readonly keys = new WeakMap<Float32Array, number>();
  private lastKey = 0;
  private readonly sentForms = new Set<number>();

  private latest: Answer | null = null;
  private mesh = EMPTY;
  private meshMoment: Moment = { clock: 0, poses: new Map() };
  private film_: Film | null = null;
  private readonly grids = new Map<number, { readonly grid: Grid; readonly full: number }>();
  /** One part of each piece that was cut, for liquid that still clings to the whole. */
  private readonly heirs = new Map<number, number>();
  private remoteChart: Chart | null = null;
  /** Its memory, which goes back when there is another one. */
  private chartBlock: ArrayBuffer | null = null;
  /** Below 0, so that it is never that of the puddle here. */
  private chartVersion = -2;

  private readonly tickets = new Map<number, Ticket>();
  private lastTicket = 0;
  private lastPuddle: PuddleShot | null = null;
  private lastBytes = 50_000;
  private loaded: LiquidShot | null = null;
  /** To go on here if the worker falls silent: the last whole snapshot, where the pieces were, and all that came after it. */
  private base: { readonly shot: LiquidShot; readonly places: readonly Place[] } | null = null;
  private journal: { readonly ticket?: number; readonly places?: readonly Place[]; redo(): void }[] = [];

  private readonly spare: ArrayBuffer[] = [];
  private used: ArrayBuffer[] = [];

  constructor(names: readonly string[], private readonly open: (names: readonly string[], isTouched: boolean) => Line | null = openLine) {
    super(names);
  }

  /** In the sky: how finely liquid is divided. While some is loose only the most of it can change. */
  grain: Level | null = null;

  /** By how many seconds the liquid in the picture is older than the jelly, before it is brought to where it is now. */
  get lag(): number {
    return this.away && this.mesh.vertices > 0 ? this.clock - this.meshMoment.clock : 0;
  }

  /** Whether the worker has woken up and answered all it was asked, or there is none. */
  get isIdle(): boolean {
    return this.opened && (!this.line || (this.isReady && this.answered === this.lastNumber));
  }

  /** Whether the worker has the liquid now. */
  get isAway(): boolean {
    return this.away;
  }

  override get volume(): number {
    return this.away && this.latest ? this.latest.volume : super.volume;
  }

  override get moves(): boolean {
    return this.away ? !this.isSettled : super.moves;
  }

  override get pool(): Pick<Puddle, "chart" | "version"> {
    return this.away ? { chart: this.remoteChart, version: this.chartVersion } : super.pool;
  }

  override get film(): Film | null {
    if (!this.away) return null;
    return (this.film_ ??= { mesh: this.mesh, ahead: Math.min(FARTHEST, this.clock - this.meshMoment.clock), moves: this.movesOf(this.mesh.pieces) });
  }

  override clear(): void {
    this.comeHome();
    this.queue = this.sentForms.size > 0 ? [{ kind: "clear" }] : [];
    this.sentForms.clear();
    this.grids.clear();
    this.heirs.clear();
    this.tickets.clear();
    this.poses.clear();
    super.clear();
  }

  override fill(state: BodyState, mould: MouldId, liquid: string): void {
    if (!this.opened) this.start();
    super.fill(state, mould, liquid);
  }

  override pour(place: Place, mould: MouldId, liquid: string, size = 1): void {
    super.pour(place, mould, liquid, size);
    if (this.away) this.tell({ kind: "pour", place: pack([place]), mould, liquid, size }, () => super.pour(place, mould, liquid, size));
  }

  override remove(id: number): void {
    super.remove(id);
    if (this.sky) this.grids.delete(id);
    if (this.away) this.tell({ kind: "remove", id }, () => super.remove(id));
  }

  override divide(id: number, portions: readonly Portion[]): void {
    if (!this.held.has(id)) return;
    this.leave();
    super.divide(id, portions);
    if (!this.away) return;
    this.tell({ kind: "divide", id, portions }, () => super.divide(id, portions));
    const whole = this.grids.get(id);
    for (const { place } of portions) if (whole) this.grids.set(place.id, whole);
    if (this.sky) this.grids.delete(id);
    if (portions[0]) this.heirs.set(id, portions[0].place.id);
    for (const old of this.heirs.keys()) if (this.heirs.size > MOST_HEIRS) this.heirs.delete(old);
    for (const { place } of portions) this.dress(place.id);
  }

  override burst(id: number, share: number, force: number): void {
    if (!this.held.has(id)) return;
    this.leave();
    if (this.away) this.tell({ kind: "burst", id, share, force }, () => super.burst(id, share, force));
    else super.burst(id, share, force);
  }

  override step(dt: number, bodies: Iterable<Body>, gravity: number): void {
    if (dt <= 0) return;
    // The worker may have been late for the first cut.
    if (!this.away && [...this.held.values()].some(isOpen)) this.leave();
    if (!this.away) return super.step(dt, bodies, gravity);
    const figures = this.figuresOf(bodies);
    let isNear = false;
    for (const figure of figures) {
      const one = this.held.get(figure.id);
      if (one) {
        this.follow(one, figure, dt, gravity);
        this.dress(figure.id);
      }
      isNear ||= figure.moved && ((one && !one.takes) || this.mesh.pieces.includes(figure.id));
    }
    if (this.isSettled && gravity === this.lastGravity) {
      this.queue = this.queue.filter(({ kind }) => kind !== "step");
      return;
    }
    if (gravity !== this.lastGravity) this.stirred = this.lastNumber + 1;
    this.clock += dt;
    this.loaded = null;
    this.lastGravity = gravity;
    this.film_ = null;
    if (!this.isSettled || isNear) this.version++;
    const last = this.queue.at(-1);
    if (last?.kind === "step") Object.assign(last, { dt: Math.min(LONGEST, last.dt + dt), gravity, figures });
    else this.queue.push({ kind: "step", dt, gravity, figures });
    this.note({ redo: () => this.advance(dt, figures, gravity) });
  }

  override save(): LiquidShot {
    if (!this.away) return super.save();
    const pockets = new Map(Array.from(this.held, ([id, { pocket, takes }]) => [id, { pocket, takes }])), ticket = ++this.lastTicket;
    const shot: Ticket = { ticket, pockets, loose: new Int16Array(0), level: this.loose.level, puddle: this.lastPuddle ?? this.puddle.save(), bytes: this.lastBytes };
    this.tickets.set(ticket, shot);
    this.queue.push({ kind: "save", ticket });
    this.journal.push({ ticket, places: this.places(), redo: () => this.fulfil(shot, super.save()) });
    return shot;
  }

  override load(shot: LiquidShot, bodies: Iterable<BodyState>): void {
    const { ticket, pockets, loose } = shot as Ticket, places = Array.from(bodies, placeOf);
    const isWhole = ticket === undefined, isCalm = isWhole && loose.length === 0 && ![...pockets.values()].some(isOpen);
    if (isCalm || (!this.away && !(this.isReady && isWhole))) {
      this.comeHome();
      this.poses = new Map(places.map(({ id, pose }) => [id, pose]));
      return super.restore(shot, places);
    }
    const same = this.away && shot === this.loaded && places.length === this.poses.size && places.every(({ id, pose }) => isSame(pose, this.poses.get(id)));
    if (same) return;
    if (!this.away) this.go();
    this.held.clear();
    for (const place of places) {
      const held = pockets.get(place.id);
      if (held) this.hold(place, { ...held.pocket, air: airOf(held.pocket.air) }, held.takes);
      if (held?.takes) this.grids.delete(place.id);
      else this.dress(place.id);
    }
    this.poses = new Map(places.map(({ id, pose }) => [id, pose]));
    this.film_ = null;
    this.since = this.lastNumber + 1;
    this.seen.clear();
    this.moved.clear();
    this.lastGravity = NaN;
    if (this.queue.at(-1)?.kind === "load") this.queue.pop();
    this.queue.push({ kind: "load", shot: isWhole ? shot : ticket, places });
    if (isWhole) {
      this.base = { shot, places };
      this.journal = [];
    }
    this.loaded = shot;
    this.version++;
  }

  /** Hands the orders of this frame over, with the surfaces of all pieces that have changed: those that moved, or all of them. */
  flush(pieces: Iterable<{ readonly state: BodyState; readonly surface: Jelly }>, all = false): void {
    const { line, queue } = this;
    if (!line) return;
    const unanswered = this.lastNumber - this.answered;
    if (unanswered > 0 && ++this.silence > PATIENCE) return this.end();
    if (!this.isReady || queue.length === 0 || unanswered >= UNANSWERED) return;
    const changed = this.away || queue.some(({ kind }) => kind === "step") ? [...pieces].filter(({ state: { id } }) => (all || this.moved.has(id) || !this.seen.has(id)) && (!this.sky || this.isCut(id))) : [];
    const length = changed.reduce((sum, { surface }) => sum + 2 * surface.position.byteLength, 0);
    const at = this.spare.findIndex(({ byteLength }) => byteLength >= length), block = at < 0 ? new ArrayBuffer(length) : this.spare.splice(at, 1)[0]!;
    let from = 0;
    for (const { surface } of changed)
      for (const list of [surface.position, surface.normal]) {
        new Float32Array(block, from, list.length).set(list);
        from += list.byteLength;
      }
    const number = ++this.lastNumber, { used } = this;
    if (this.moved.size > 0 || !queue.every(isStill)) this.stirred = number;
    const orders = queue.map((order): Order => (order.kind === "step" ? this.sentStep(order) : order.kind === "load" ? this.sentLoad(order) : order));
    this.queue = [];
    this.used = [];
    this.moments.set(number, { clock: this.clock, poses: new Map(this.poses) });
    for (const { state } of changed) this.seen.add(state.id);
    const skins = changed.map(({ state: { id }, surface: { position: list } }) => ({ id, length: list.length }));
    line.send({ number, orders, skins, block, coarse: this.coarse, sky: this.sky, fixed: this.sky ? this.grain : (this.thermostat?.fixed ?? null), used }, [block, ...used]);
  }

  /** Whether liquid runs out of it. In the sky the exact surface of all others does not matter to liquid. */
  private isCut(id: number): boolean {
    const one = this.held.get(id);
    return one !== undefined && isOpen(one);
  }

  /** The worker has said that nothing moves, and has not been told of anything new since. */
  private get isSettled(): boolean {
    const { latest } = this;
    return latest !== null && !latest.moves && latest.number >= this.stirred && this.moved.size === 0 && this.queue.every(isStill);
  }

  private start(): void {
    this.opened = true;
    const line = (this.line = this.open(this.names, this.thermostat?.isTouched ?? false));
    if (!line) return;
    line.onAnswer = (answer) => {
      this.silence = 0;
      if (answer === HELLO) this.isReady = true;
      else this.receive(answer);
    };
    line.onEnd = () => this.end();
  }

  /** The worker finds out what a particle costs there. */
  protected override adapt(thermostat: Thermostat, gravity: number): void {
    if (!this.isReady || this.away) return super.adapt(thermostat, gravity);
    if (this.isWarm || gravity === 0) return;
    this.isWarm = true;
    this.queue.push({ kind: "warm", gravity });
  }

  /** Gives everything to the worker, if there is one and nothing is loose yet. */
  private leave(): void {
    if (this.away || !this.isReady || this.loose.count > 0) return;
    const shot = super.save(), places = this.places();
    this.go();
    this.queue.push({ kind: "load", shot, places });
    this.base = { shot, places };
    this.remoteChart = this.puddle.chart;
  }

  private go(): void {
    this.away = true;
    this.since = this.lastNumber + 1;
    this.known.clear();
    this.seen.clear();
    this.moved.clear();
    this.mesh = EMPTY;
    this.latest = null;
    this.film_ = null;
    this.chartVersion--;
    this.journal = [];
    this.lastGravity = NaN;
    if (this.thermostat) this.thermostat.isElsewhere = true;
  }

  private comeHome(): void {
    this.away = false;
    this.base = this.loaded = null;
    this.journal = [];
    // Snapshots that are still to come hold what was ordered before them.
    if (!this.queue.some(({ kind }) => kind === "save")) this.queue = [];
    this.recycle(this.mesh);
    this.mesh = EMPTY;
    this.film_ = null;
    if (this.thermostat) this.thermostat.isElsewhere = false;
  }

  /** The worker is gone, or as good as gone. What it had goes on here from the last snapshot, with all that has happened since. */
  private end(): void {
    const { line, away, base, journal, poses } = this;
    if (!line) return;
    this.line = null;
    this.isReady = false;
    line.onAnswer = line.onEnd = null;
    line.close();
    this.comeHome();
    this.queue = [];
    if (this.sky) return this.goOnWithout();
    if (!away || !base) return;
    super.restore(base.shot, base.places);
    for (const { redo } of journal) redo();
    for (const id of this.held.keys()) if (!poses.has(id)) super.remove(id);
    this.version++;
  }

  /** What was loose in the sky is lost with the worker. The pockets are still here, those that are open without liquid. */
  private goOnWithout(): void {
    this.grids.clear();
    this.heirs.clear();
    for (const one of this.held.values()) if (!one.takes) Object.assign(one, { within: 0, emptied: true });
    this.version++;
  }

  private tell(order: Waiting, redo: () => void): void {
    this.loaded = null;
    this.queue.push(order);
    this.note({ redo });
  }

  /** In the sky nobody takes snapshots, so the list would only grow, and liquid is gone in a moment anyway. */
  private note(entry: (typeof this.journal)[number]): void {
    if (!this.sky) this.journal.push(entry);
  }

  private places(): Place[] {
    return Array.from(this.held, ([id, { pose, reach }]) => ({ id, pose, reach }));
  }

  private figuresOf(bodies: Iterable<Body>): Figure[] {
    const before = this.poses;
    this.poses = new Map();
    return Array.from(bodies, (body) => {
      const { state: { id }, mould, sides, surface: { position } } = body, known = before.get(id), moved = !known || body.state.velocity.some((v) => v !== 0);
      const pose = moved ? poseOf(body.state) : known;
      this.poses.set(id, pose);
      if (moved) this.moved.add(id);
      return { id, pose, reach: reachOf(body.state, pose), size: body.state.size ?? 1, moved, mould, sides, position };
    });
  }

  private sentStep({ dt, gravity, figures }: Step): Order {
    const places = pack(figures.map(({ id, pose, reach }) => ({ id, pose, reach, moved: this.moved.has(id) })));
    const fresh = figures.filter(({ id }) => !this.known.has(id)).map(({ id, mould, size, sides }) => ({ id, mould, size, sides })), there = new Set(places.ids);
    this.moved.clear();
    for (const { id } of fresh) this.known.add(id);
    for (const set of [this.known, this.seen]) for (const id of set) if (!there.has(id)) set.delete(id);
    return { kind: "step", dt, gravity, places, fresh };
  }

  private sentLoad({ shot, places }: Load): Order {
    // The worker forgets all others.
    const there = new Set(places.map(({ id }) => id));
    for (const id of this.known) if (!there.has(id)) this.known.delete(id);
    if (typeof shot === "number") return { kind: "load", shot, places: pack(places) };
    const { loose, level, puddle } = shot, pockets = Array.from(shot.pockets, ([id, { pocket, takes }]) => this.sent(id, pocket, takes));
    return { kind: "load", shot: { pockets, loose, level, puddle }, places: pack(places) };
  }

  private sent(id: number, { mould, size, liquid, points, openings, sides, volume, air }: Pocket, takes: boolean): SentPocket {
    let key = this.keys.get(points);
    if (key === undefined) this.keys.set(points, (key = ++this.lastKey));
    const isKnown = this.sentForms.has(key);
    this.sentForms.add(key);
    return { id, key, form: isKnown ? null : { mould, size, liquid, points, openings, sides }, volume, air, takes };
  }

  private receive(answer: Answer): void {
    const { number, changed, pockets, shares, mesh, chart, saved, gushes, report } = answer, moment = this.moments.get(number)!;
    this.answered = number;
    this.moments.delete(number);
    if (this.spare.length < SPARE) this.spare.push(answer.used);
    this.keep(saved);
    this.thermostat?.hear({ ...report, level: levelOf(report.level) });
    if (!this.away || number < this.since) {
      if (mesh) this.recycle(mesh);
      if (shares) this.used.push(shares);
      if (chart) this.used.push(chart.block);
      return;
    }
    this.latest = answer;
    for (const { id, volume, within, takes, full, grid } of pockets) {
      const one = this.held.get(id);
      // Nothing comes back in the sky.
      if (!one && this.sky) continue;
      if (grid) {
        const { cell, from, size, at } = grid;
        this.grids.set(id, { full, grid: { cell, from: new THREE.Vector3(...from), size, share: new Float32Array(shares!.slice(at, at + 4 * size[0] * size[1] * size[2])) } });
      } else this.grids.delete(id);
      if (!one) continue;
      this.adopt(one, volume, within, takes);
      this.dress(id);
    }
    if (shares) this.used.push(shares);
    if (chart !== undefined) this.draw(chart);
    if (mesh) {
      this.recycle(this.mesh);
      this.mesh = mesh;
      this.meshMoment = moment;
      this.film_ = null;
    } else {
      // It is still the same, and so are the places of all it touches.
      this.meshMoment = { ...this.meshMoment, clock: moment.clock };
    }
    if (changed) this.version++;
    for (const { at, strength } of gushes) this.onGush?.(new THREE.Vector3(...at), strength);
  }

  private adopt(one: Held, volume: number, within: number, takes: boolean): void {
    if (takes && !one.takes) Object.assign(one.pocket.air, levelAir());
    const isNew = takes && (!one.takes || one.pocket.volume !== volume);
    one.takes = takes;
    one.within = within;
    one.pocket.volume = volume;
    if (isNew) this.refresh(one);
  }

  /** Shows the particles in an open pocket, where that is now. */
  private dress(id: number): void {
    const one = this.held.get(id), last = this.grids.get(id);
    if (!one || (one.takes && !last)) return;
    one.view = { ...one.view, pose: one.pose, full: one.takes ? one.view.full : (last?.full ?? one.view.full), inside: last?.grid ?? null };
  }

  private draw(chart: Answer["chart"]): void {
    this.chartVersion--;
    if (this.chartBlock) this.used.push(this.chartBlock);
    this.remoteChart = this.chartBlock = null;
    if (!chart) return;
    const { frame, tiles, block } = chart, cells = 4 * frame.wide * frame.high, tops = (frame.wide * frame.high) / PUDDLE_TILE ** 2;
    this.chartBlock = block;
    this.remoteChart = { ...frame, cells: new Float32Array(block, 0, cells), tops: new Float32Array(block, 4 * cells, tops), tiles: new Uint16Array(block, 4 * (cells + tops), tiles) };
  }

  private fulfil(shot: Mutable<Ticket>, by: LiquidShot): void {
    Object.assign(shot, by);
    delete shot.ticket;
  }

  private keep(saved: Answer["saved"]): void {
    for (const { ticket, pockets, loose, level, puddle } of saved) {
      this.lastPuddle = puddle ?? this.lastPuddle;
      const shot = this.tickets.get(ticket);
      if (!shot) continue;
      this.tickets.delete(ticket);
      const forms = shot.pockets, bytes = (this.lastBytes = loose.byteLength + (puddle?.bytes ?? 0) + 200 * pockets.length);
      const held = new Map(pockets.flatMap(({ id, volume, air, takes }) => (forms.has(id) ? [[id, { pocket: { ...forms.get(id)!.pocket, volume, air: airOf(air) }, takes }]] : [])));
      this.fulfil(shot, { pockets: held, loose, level: levelOf(level), puddle: this.lastPuddle!, bytes });
      const at = this.journal.findIndex((entry) => entry.ticket === ticket);
      if (at < 0) continue;
      this.base = { shot, places: this.journal[at]!.places! };
      this.journal.splice(0, at + 1);
    }
  }

  private recycle({ block }: Mesh): void {
    if (block.byteLength > 0) this.used.push(block);
  }

  private movesOf(pieces: readonly number[]): Float32Array {
    const moves = new Float32Array(12 * pieces.length), { poses } = this.meshMoment, shift = new THREE.Vector3();
    pieces.forEach((id, i) => {
      const then = poses.get(id), now = this.poses.get(id) ?? this.poses.get(this.heirs.get(id) ?? -1);
      if (!then || !now || then === now) return;
      // now.place + now.turn * (then.back * (p - then.place) + then.middle - now.middle) - p
      const turn = now.turn.clone().multiply(then.back), m = turn.elements;
      shift.copy(then.middle).sub(now.middle).applyMatrix3(now.turn).add(now.place).sub(then.place.clone().applyMatrix3(turn));
      for (let k = 0; k < 3; k++) moves.set([m[k]! - +(k === 0), m[k + 3]! - +(k === 1), m[k + 6]! - +(k === 2), shift.getComponent(k)], 12 * i + 4 * k);
    });
    return moves;
  }
}

/** Whether it changes nothing for liquid that is at rest. */
const isStill = ({ kind }: Waiting): boolean => kind === "step" || kind === "save";
const isOpen = ({ pocket: { openings } }: { readonly pocket: Pocket }): boolean => openings.length > 0;
const isSame = (a: Pose, b: Pose | undefined): boolean => b !== undefined && a.place.equals(b.place) && a.turn.equals(b.turn);
