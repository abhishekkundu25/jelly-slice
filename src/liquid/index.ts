import * as THREE from "three";
import type { BodyShape, BodyState, MouldId, Vec3 } from "../core/types";
import { CORES, coreField } from "../geometry/core";
import { aboveSurface, copyAir, findSurface, levelAir, moveAir, type Surface } from "./air";
import { Inside, type Grid } from "./inside";
import { thicknessOf, type Thickness } from "./kinds";
import { GAP, HEAVY, Loose, MOST, PARTICLE, type Level } from "./loose";
import { cubeAt, cubesOf, GRAIN, pointsIn, pointsOn, poseOf, roomIn, SPECK, toRest, toWorld, type Opening, type Pocket, type Pose, type Side } from "./pocket";
import { Puddle, type PuddleShot } from "./puddle";
import type { Film } from "./remote";
import type { Thermostat } from "./thermostat";
import { depthIn, speedAt, type Solid } from "./walls";

export { poseOf, sidesOf, type Side } from "./pocket";

/** Share of a pocket that is filled. The rest is air. */
const FULL = 0.8;
/** An opening pours less while the other side of the cut is nearer than `APART`, and nothing at all when it is shut. */
const APART = 0.16, SHUT = 0.075;
/** Without weight all of it comes loose when a cut opens this far, while both sides still hang together. */
const PARTS = 0.015;
/** Liquid goes from one side of a cut to the other while they are this near. */
const JOINED = 0.1;
/** A layer this thin stays on the walls. */
const COAT = 0.012;
/** A pocket that is faster than this takes its liquid along for the rest of the way, or its walls would run over it. */
const FASTEST = 9;
/** A surface that has turned or gone down by less than this looks the same. */
const CALM = 2e-4;
/** Downward acceleration of what runs out, as a part of that of jelly. */
const WEIGHT = 0.5;
/** A blow makes no more particles than this. */
const MOST_SPLASH = 600;
/** An opening pours when this much would have run out. Less only sloshes at the rim. */
const SPILL = 3 * PARTICLE;
/** Particles in the hidden pour of the thermostat. */
const TRIAL = 512;
/** All of the liquid comes loose when more than this stands above the rim. Less runs over it bit by bit, which costs far less but makes strings. */
const MUCH = 100 * PARTICLE;
/** More than `HEAVY` while there is little room for more particles. */
const HEAVIEST = 1.4;
/**
 * Of the pockets that a cut opens at once, no more come loose in one step than make so many particles, but always one and
 * what is on the other side of its cut, which would take in the liquid of the first. All together would stall the picture.
 */
const AT_ONCE = 800;
/** In the sky the surface of a pocket is found with every so many of its points. */
const SKIPS = 4;
/** Liquid is never moved farther than this towards that on the other side. */
const WIDEST_LEAP = 0.25;
/** In the sky an opening gets at least this part of all particles, if need be those of liquid that is about to leave the picture. */
const FAIR = 1 / 8;
/** Seconds in which particles replace a level in the picture, and the other way round. */
const HAND_OVER = 0.1, HAND_BACK = 0.4;
/** Particles in a cup lie still when their middle and their volume have stayed this near to the mean of the last `LATELY` seconds for so long. */
const NEAR = 0.006, SAME = 0.02, LATELY = 0.25, WAIT = 0.4;

/** Half the width and height of a picture with 0 in its middle, and the part of its speed that the air takes from liquid in a second. */
export interface Sky {
  readonly x: number;
  readonly y: number;
  readonly drag: number;
}

/** What to show of the liquid in one piece. */
export interface PocketView {
  readonly pose: Pose;
  readonly surface: Surface;
  /** 0 to 1. */
  readonly full: number;
  /** Shown instead of the surface while the liquid is particles. */
  readonly inside: Grid | null;
}

/** Liquid outside the pockets, as the skin needs it. */
export type Drops = Pick<Loose, "count" | "place" | "volume" | "kind" | "wall" | "pairs" | "pair" | "close" | "gap">;

/** A piece of jelly, and the cuts that made it of its mould, or null if it has another shape. */
export interface Body {
  readonly state: BodyState;
  readonly surface: { readonly position: Float32Array };
  readonly mould: MouldId;
  readonly sides: readonly Side[] | null;
}

/** The same for the liquid, which may be on another thread. */
export interface Figure {
  readonly id: number;
  readonly pose: Pose;
  /** Whether it has moved since the last step. If not, its pose is the same as then. */
  readonly moved: boolean;
  /** No part of it is farther from its middle. */
  readonly reach: number;
  readonly size: number;
  readonly mould: MouldId;
  readonly sides: readonly Side[] | null;
  /** Of the vertices of its surface. */
  readonly position: Float32Array;
}
export type Place = Pick<Figure, "id" | "pose" | "reach">;

/** What one part of a cut jelly gets of the pocket. */
export interface Portion {
  readonly place: Place;
  readonly points: Float32Array;
  readonly openings: readonly Opening[];
  readonly side: Side;
  /** Of the liquid that is not loose. */
  readonly share: number;
  /** From the middle of the part to that of the whole. */
  readonly shift: THREE.Vector3;
}

export interface HeldShot {
  readonly pocket: Pocket;
  readonly takes: boolean;
}

/** Everything at one moment, to come back to it. */
export interface LiquidShot {
  readonly pockets: ReadonlyMap<number, HeldShot>;
  readonly loose: Int16Array;
  /** How large the particles were. */
  readonly level: Level;
  readonly puddle: PuddleShot;
  readonly bytes: number;
}

export interface Held extends Solid {
  view: PocketView;
  /** Room to sort the points in. */
  readonly sorted: Float32Array;
  /** Velocity of the piece in the last step. */
  speed: THREE.Vector3 | null;
  still: boolean;
  /** The volume that the view is of. */
  shown: number;
  /** The view when `version` last grew for it. */
  seen: PocketView;
  /** What would have run out of its openings by now. */
  due: number;
  inside: Inside | null;
  /** How much the particles count in the picture, 0 to 1. */
  mix: number;
  /** The volume of the particles in it and their middle, now and as a running mean, and for how long both have hardly changed. */
  within: number;
  readonly middle: THREE.Vector3;
  readonly mean: { within: number; readonly middle: THREE.Vector3 };
  calm: number;
  /** A blow has thrown all of it out. */
  emptied: boolean;
}

/** Tells that liquid has begun to run out. `strength` is 0 to 1. */
export type Gush = (at: THREE.Vector3, strength: number) => void;

/**
 * All liquid: what is in pockets, what is on its way and what stands on the table. None is ever lost on the way.
 *
 * In a closed pocket, or in a cup that holds it, liquid is only a volume with a surface, see air.ts. Once it can get out
 * of a cut, all of it becomes particles, inside the pocket as well, which move as the jelly and gravity make them. When
 * the rest of them lies still in a cup, it has a surface again.
 */
export class Liquids {
  readonly puddle: Puddle;
  readonly loose: Loose;
  /** The walls that loose liquid had in the last step. */
  solids: readonly { readonly id: number; readonly solid: Solid }[] = [];
  onGush: Gush | null = null;
  /** Chooses how finely loose liquid is divided. Without it, as finely as can be. */
  thermostat: Thermostat | null = null;
  /** Grows whenever anything looks different. */
  version = 0;
  /**
   * Half the width and height of the picture that jelly flies through, or null for jelly on a table. Up there liquid falls
   * as fast as jelly, so all of a pocket comes loose as soon as it is open, and what leaves the picture is gone.
   */
  sky: Sky | null = null;
  /** Whether the surface of loose liquid is to have fewer and larger triangles, for slow devices. */
  coarse = false;
  private readonly kinds: readonly Thickness[];
  protected readonly held = new Map<number, Held>();
  /** Pieces without a pocket, which loose liquid runs along. Empty while there is none. */
  private bare = new Map<number, Solid>();
  /** Pieces that are gone, with particles in them that go as well. */
  private leaving: { readonly id: number; readonly solid: Solid }[] = [];
  /** Where loose liquid was after the last step, and whether it lies still. */
  private readonly lay = new Float32Array(3 * MOST);
  private lying = 0;
  private rests = false;
  private cuts = 0;
  /** How many particles have come out of pockets in this step. */
  private spilt = 0;
  /** The pocket that has to follow, as it lies across from one of these. */
  private twin: Held | null = null;
  private seed = 1;

  /** `names` are the ids of all liquids, the thickest first. */
  constructor(protected readonly names: readonly string[]) {
    this.kinds = names.map(thicknessOf);
    this.puddle = new Puddle(this.kinds);
    this.loose = new Loose(this.kinds);
  }

  clear(): void {
    this.held.clear();
    this.bare.clear();
    this.leaving = [];
    this.solids = [];
    this.loose.clear();
    this.puddle.clear();
    this.puddle.show();
    this.version++;
  }

  /** Fills the pocket of a whole jelly. */
  fill(state: BodyState, mould: MouldId, liquid: string): void {
    this.pour(placeOf(state), mould, liquid, state.size);
  }

  pour(place: Place, mould: MouldId, liquid: string, size = 1): void {
    const points = pointsIn(mould);
    this.hold(place, { mould, size, liquid, points, openings: [], sides: [], volume: (FULL * points.length * SPECK) / 3, air: levelAir() }, true);
  }

  /** The liquid went with the piece, unless all of it was thrown out before. */
  remove(id: number): void {
    const one = this.held.get(id);
    if (!one) return;
    if (!one.takes && !one.emptied && one.within > 0) this.leaving.push({ id, solid: { ...one, takes: true } });
    this.held.delete(id);
    this.version++;
  }

  viewOf(id: number): PocketView | undefined {
    return this.held.get(id)?.view;
  }

  /** Whether part of a pocket is in this piece, full or empty. */
  has(id: number): boolean {
    return this.held.has(id);
  }

  volumeIn(id: number): number {
    const one = this.held.get(id);
    return one ? inWorld(one.pocket) + one.within : 0;
  }

  /** All liquid there is. */
  get volume(): number {
    return [...this.held.values()].reduce((sum, { pocket }) => sum + inWorld(pocket), this.puddle.volume + this.loose.total);
  }

  get moves(): boolean {
    return this.puddle.moves || (this.loose.count > 0 && !this.rests) || [...this.held.values()].some(({ still }) => !still);
  }

  /** The puddles for the picture. */
  get pool(): Pick<Puddle, "chart" | "version"> {
    return this.puddle;
  }

  /** The surface of loose liquid, if somebody else has made it already. */
  get film(): Film | null {
    return null;
  }

  /** The particles for the skin. Of those in a pocket it shows only what stands out of the opening. */
  get drops(): Drops {
    const { count, place, kind, pairs, pair, close, gap, shownWall: wall, shownVolume: volume } = this.loose;
    return { count, place, kind, pairs, pair, close, gap, wall, volume };
  }

  /** What there is in each pocket, and what it looks like. */
  *pockets(): Iterable<{ readonly id: number; readonly volume: number; readonly within: number; readonly takes: boolean; readonly view: PocketView }> {
    for (const [id, { pocket: { volume }, within, takes, view }] of this.held) yield { id, volume, within, takes, view };
  }

  /**
   * Divides the pocket of a piece that was cut, if it has one. The pose is the one from before, and each side belongs to one
   * part. Returns whether the cut goes through the pocket.
   */
  split(id: number, pose: Pose, parts: readonly BodyState[], cuts: readonly Side[]): boolean {
    const whole = this.held.get(id);
    if (!whole) return false;
    const portions = this.portionsOf(whole, pose, parts, cuts), key = this.cuts;
    this.divide(id, portions);
    return portions.some(({ openings }) => openings.some((opening) => opening.key === key));
  }

  private portionsOf(whole: Held, pose: Pose, parts: readonly BodyState[], cuts: readonly Side[]): Portion[] {
    const { pocket } = whole, { points, openings, mould } = pocket;
    const surface = findSurface(pocket, pose, whole.sorted), spot = new THREE.Vector3();
    const { normal: across, reach } = cuts[0]!;
    const key = ++this.cuts, fresh = pointsOn(mould, across.clone().multiplyScalar(reach), across);
    const size = parts[0]!.shape.lattice.cellSize;
    const cubes = parts.map(cubesOf), poses = parts.map(poseOf);
    const inside = (x: number, y: number, z: number) => pocket.sides.every(({ normal: n, reach: far }) => n.x * x + n.y * y + n.z * z < far + 1e-4);
    /** The part that has a point. */
    const ownerOf = (x: number, y: number, z: number): number => {
      const cube = cubeAt(x, y, z, size);
      let same = 0;
      for (let i = 0; i < parts.length; i++) {
        const { normal: n, reach: far } = cuts[i]!;
        if (n.x * x + n.y * y + n.z * z > far) continue;
        if (cubes[i]!.has(cube)) return i;
        same = i;
      }
      return same;
    };
    const mine = parts.map(() => [] as number[]), wet = parts.map(() => 0);
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!, owner = ownerOf(x, y, z);
      mine[owner]!.push(x, y, z);
      if (aboveSurface(surface, toWorld(pose, x, y, z, spot).sub(pose.place)) <= 0) wet[owner]!++;
    }
    // Of a last drop no point may be wet.
    const shares = wet.some((count) => count > 0) ? wet : mine.map(({ length }) => length), all = shares.reduce((sum, share) => sum + share, 0);
    const divided = openings.map((opening) => {
      const lists = parts.map(() => [] as number[]);
      for (let i = 0; i < opening.points.length; i += 3) {
        const x = opening.points[i]!, y = opening.points[i + 1]!, z = opening.points[i + 2]!;
        lists[ownerOf(x, y, z)]!.push(x, y, z);
      }
      return lists;
    });
    return parts.flatMap((part, i) => {
      if (mine[i]!.length === 0) return [];
      const side = cuts[i]!;
      const cut: number[] = [];
      for (let k = 0; k < fresh.length; k += 3) {
        const x = fresh[k]!, y = fresh[k + 1]!, z = fresh[k + 2]!;
        if (inside(x, y, z) && cubes[i]!.has(cubeAt(x + 0.02 * side.normal.x * -1, y - 0.02 * side.normal.y, z - 0.02 * side.normal.z, size))) cut.push(x, y, z);
      }
      const kept: Opening[] = openings.flatMap((opening, k) => (divided[k]![i]!.length > 0 ? [{ ...opening, points: Float32Array.from(divided[k]![i]!) }] : []));
      if (cut.length > 0) kept.push({ key, points: Float32Array.from(cut), middle: middleOf(cut), side });
      return { place: { id: part.id, pose: poses[i]!, reach: reachOf(part, poses[i]!) }, points: Float32Array.from(mine[i]!), openings: kept, side, share: shares[i]! / all, shift: pose.place.clone().sub(poses[i]!.place) };
    });
  }

  /** Puts the parts of a pocket in the place of the whole. */
  divide(id: number, portions: readonly Portion[]): void {
    const whole = this.held.get(id);
    if (!whole) return;
    this.held.delete(id);
    this.version++;
    const { pocket: { mould, size, liquid, sides, volume, air }, takes } = whole;
    for (const { place, points, openings, side, share, shift } of portions) {
      const own = copyAir(air);
      own.ball?.at.add(shift);
      this.hold(place, { mould, size, liquid, points, openings, sides: [...sides, side], volume: volume * share, air: own }, takes);
    }
  }

  /** Throws a share of the liquid in a piece out to all sides, as a blow does. */
  burst(id: number, share: number, force: number): void {
    const one = this.held.get(id);
    if (!one) return;
    // More than there is room for would seem to go through the jelly, but from a machine all of it has to come out.
    const { gap, particle, level: { most } } = this.loose, { pocket, view: { pose } } = one, much = pocket.size ** 3, all = inWorld(pocket), volume = share === 1 ? all : Math.min(share * all, Math.max(0, 0.9 * (most - this.loose.count) * particle));
    if (share === 1) one.takes = false, (one.within = 0), (one.emptied = true);
    if (volume <= 0) return;
    pocket.volume -= volume / much;
    const count = Math.min(Math.ceil(volume / particle), MOST_SPLASH), kind = this.names.indexOf(pocket.liquid);
    const p = new THREE.Vector3(), way = new THREE.Vector3(), rest = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const pick = 3 * Math.floor((this.random() * pocket.points.length) / 3), angle = 2 * Math.PI * this.random();
      toWorld(pose, pocket.points[pick]!, pocket.points[pick + 1]!, pocket.points[pick + 2]!, p);
      way.set(Math.cos(angle), 0.3 + this.random(), Math.sin(angle)).normalize();
      for (let k = 0; k < 40 && depthIn(pocket, toRest(pose, p.x, p.y, p.z, rest)).depth < gap / 2; k++) p.addScaledVector(way, gap);
      const speed = force * (0.8 + 3 * this.random());
      this.release(kind, volume / count, this.sky ? p : p.setY(Math.max(0.05, p.y)), way.multiplyScalar(speed));
    }
    one.still = false;
    this.onGush?.(pose.place, 1);
    this.version++;
  }

  /** Makes liquid loose. Without room for more particles it goes down at once. */
  private release(kind: number, volume: number, { x, y, z }: THREE.Vector3, speed: THREE.Vector3): void {
    if (!this.loose.add(kind, volume, x, y, z, speed.x, speed.y, speed.z) && !this.sky) this.puddle.add(kind, x, z, volume, 4 * this.loose.gap);
  }

  /** `gravity` is that of the jelly, with 0 for none. */
  step(dt: number, bodies: Iterable<Body>, gravity: number): void {
    if (dt > 0) this.advance(dt, Array.from(bodies, figureOf), gravity);
  }

  advance(dt: number, all: readonly Figure[], gravity: number): void {
    this.spilt = 0;
    this.twin = null;
    for (const figure of all) {
      const one = this.held.get(figure.id);
      if (one) this.follow(one, figure, dt, gravity);
    }
    if (this.thermostat && this.loose.count === 0) this.adapt(this.thermostat, gravity);
    if (this.sky && this.thermostat?.fixed) this.grade(this.thermostat.fixed);
    const { sky } = this, weight = sky ? gravity : WEIGHT * gravity;
    // What falls together with its liquid is like without weight.
    for (const [id, one] of this.held) if (one.takes && one.pocket.volume > 0) this.leak(id, one, dt, sky ? 0 : gravity);
    const { thermostat } = this, start = thermostat ? performance.now() : 0, { count } = this.loose;
    this.followBare(all, dt);
    if (this.loose.count > 0) {
      if (!sky) for (const one of this.held.values()) if (!one.takes) this.carry(one);
      this.gather();
      this.loose.step(dt, weight, this.solids.map(({ solid }) => solid), sky ?? this.puddle).forEach((volume, i) => {
        const { pocket } = this.solids[i]!.solid;
        if (volume > 0) pocket.volume += volume / pocket.size ** 3;
      });
    }
    this.leaving = [];
    this.rests = this.isWhereItWas();
    if (!this.rests) this.version++;
    this.survey();
    for (const [id, one] of this.held) this.settle(id, one, dt, gravity);
    thermostat?.solved(performance.now() - start, this.rests ? 0 : count, dt);
    if (sky) return;
    if (this.puddle.moves) {
      this.puddle.unblock();
      for (const { position } of all) this.puddle.block(position);
      this.puddle.update(dt);
    } else if (this.rests) return;
    const { version } = this.puddle;
    this.puddle.show(this.drops);
    if (this.puddle.version !== version) this.version++;
  }

  /** Lists the walls of all pieces. */
  private gather(): void {
    const all = (map: ReadonlyMap<number, Solid>) => Array.from(map, ([id, solid]) => ({ id, solid }));
    this.solids = [...all(this.held), ...this.leaving, ...all(this.bare)];
  }

  /** Makes particles as large as they have to be here, while there are none. */
  protected adapt(thermostat: Thermostat, gravity: number): void {
    if (this.held.size === 0) return;
    if (this.sky) {
      this.readyMoulds();
      return;
    }
    if (thermostat.tries && gravity > 0) this.rehearse(thermostat, gravity);
    const pockets = [...this.held.values()].map(({ pocket }) => pocket);
    const radius = Math.min(...pockets.flatMap(({ mould }) => CORES[mould].flatMap(({ radii }) => radii)));
    this.loose.refine(thermostat.choose(pockets.reduce((sum, { volume }) => sum + volume, 0), radius));
    this.readyMoulds();
  }

  /** In the sky somebody else chooses. Particles that are there keep their size, but fewer of them may be there at once. */
  private grade(level: Level): void {
    const { loose } = this, { level: now } = loose;
    if (loose.count === 0 || level.scale === now.scale) loose.refine(level);
    else if (level.most !== now.most) loose.refine({ ...now, most: level.most });
  }

  /** So that the first cut need not wait for it. */
  private readyMoulds(): void {
    for (const { pocket: { mould } } of this.held.values()) this.loose.mould(mould);
  }

  /** One step of the hidden pour, while no liquid is loose. */
  rehearse(thermostat: Thermostat, gravity: number): void {
    thermostat.tryOut(this.loose.rehearse(TRIAL, WEIGHT * gravity, this.puddle), TRIAL);
  }

  /** Whether the solver has left all loose liquid alone, as it does with what sleeps. */
  private isWhereItWas(): boolean {
    const { lay, lying, loose: { count, place } } = this;
    let same = count === lying;
    for (let i = 0; same && i < 3 * count; i++) same = place[i] === lay[i];
    if (same) return true;
    lay.set(place.subarray(0, 3 * count));
    this.lying = count;
    return false;
  }

  private carry(one: Held): void {
    const { pose, last, reach, took, pocket: { mould, sides } } = one, { place, count, gap } = this.loose;
    let turned = 0;
    for (let k = 0; k < 9; k++) turned += (pose.turn.elements[k]! - last.turn.elements[k]!) ** 2;
    const far = pose.place.distanceTo(last.place) + reach * Math.sqrt(turned), part = 1 - (FASTEST * took) / far;
    if (part <= 0) return;
    const turn = last.turn.clone();
    for (let k = 0; k < 9; k++) turn.elements[k]! += part * (pose.turn.elements[k]! - turn.elements[k]!);
    const on: Pose = { place: last.place.clone().lerp(pose.place, part), turn, back: turn.clone().invert(), middle: pose.middle };
    const field = coreField(CORES[mould]), p = new THREE.Vector3();
    for (let i = 0; i < 3 * count; i += 3) {
      toRest(last, place[i]!, place[i + 1]!, place[i + 2]!, p);
      if (field(p.x, p.y, p.z) > gap / 2 || sides.some(({ normal, reach: end }) => normal.dot(p) > end)) continue;
      toWorld(on, p.x, p.y, p.z, p).toArray(place, i);
    }
    one.last = on;
  }

  /** Moves the walls of the pieces without a pocket, which only loose liquid needs. */
  private followBare(all: readonly Figure[], dt: number): void {
    const before = this.bare;
    this.bare = new Map();
    if (this.loose.count === 0) return;
    for (const figure of all) {
      const { id, mould, sides } = figure;
      if (!sides || this.held.has(id)) continue;
      const known = before.get(id), pose = known && !figure.moved ? known.pose : figure.pose;
      const pocket = known?.pocket ?? { mould, size: figure.size, liquid: "", points: new Float32Array(0), openings: [], sides, volume: 0, air: levelAir() };
      this.bare.set(id, { pocket, pose, last: known?.pose ?? pose, took: dt, reach: known?.reach ?? figure.reach, takes: true });
    }
  }

  save(): LiquidShot {
    const pockets = new Map([...this.held].map(([id, { pocket, takes }]) => [id, { pocket: { ...pocket, air: copyAir(pocket.air) }, takes }]));
    const loose = this.loose.save(), puddle = this.puddle.save(), { level } = this.loose;
    return { pockets, loose, level, puddle, bytes: loose.byteLength + puddle.bytes + 200 * pockets.size };
  }

  /** Goes back to a moment. The bodies are those of that moment, in their places. */
  load(shot: LiquidShot, bodies: Iterable<BodyState>): void {
    this.restore(shot, Array.from(bodies, placeOf));
  }

  restore({ pockets, loose, level, puddle }: LiquidShot, places: readonly Place[]): void {
    const before = new Map(this.held);
    this.held.clear();
    this.bare.clear();
    this.leaving = [];
    this.rests = false;
    const same = level === this.loose.level;
    this.loose.clear();
    this.loose.refine(level);
    this.loose.load(loose);
    this.puddle.load(puddle);
    for (const place of places) {
      const shot = pockets.get(place.id);
      if (!shot) continue;
      const one = this.hold(place, { ...shot.pocket, air: copyAir(shot.pocket.air) }, shot.takes);
      if (!one.takes) one.inside = (same && before.get(place.id)?.inside) || null;
    }
    this.survey();
    for (const one of this.held.values()) if (!one.takes) this.showInside(one);
    this.puddle.show(this.drops);
    this.version++;
  }

  /** Finds the walls of loose liquid after `restore`, for a picture that is drawn later. */
  feel(): void {
    this.gather();
    this.loose.feel(this.solids.map(({ solid }) => solid));
  }

  private random(): number {
    return (this.seed = (this.seed * 48271) % 2147483647) / 2147483647;
  }

  protected hold({ id, pose, reach }: Place, pocket: Pocket, takes: boolean): Held {
    const count = pocket.points.length / 3, sorted = new Float32Array(this.sky ? Math.ceil(count / SKIPS) : count), view = this.look(pocket, pose, sorted);
    const one: Held = {
      pocket, sorted, view, seen: view, pose, last: pose, took: 1, reach, speed: null, still: false, shown: pocket.volume, takes,
      due: 0, inside: null, mix: takes ? 0 : 1, within: 0, middle: new THREE.Vector3(), mean: { within: 0, middle: new THREE.Vector3() }, calm: 0, emptied: false,
    };
    this.held.set(id, one);
    this.version++;
    return one;
  }

  private look(pocket: Pocket, pose: Pose, sorted: Float32Array): PocketView {
    const surface = findSurface(pocket, pose, sorted), all = SPECK * (pocket.points.length / 3), over = pocket.volume - all;
    // What does not fit stands above the opening, and runs off.
    const wide = over > 0 ? pocket.openings.reduce((sum, { points }) => sum + (points.length / 3) * GRAIN ** 2, 0) : 0;
    return { pose, surface: wide > 0 ? { ...surface, height: surface.height + (pocket.size * over) / wide } : surface, full: Math.min(1, pocket.volume / all), inside: null };
  }

  /** Moves the pocket with its piece, and the air in it. */
  protected follow(one: Held, figure: Figure, dt: number, gravity: number): void {
    const { pocket, view: before } = one;
    const moved = one.speed === null || figure.moved;
    const pose = moved ? figure.pose : before.pose;
    one.last = before.pose;
    one.pose = pose;
    one.took = dt;
    const speed = pose.place.clone().sub(before.pose.place).divideScalar(dt), change = speed.clone().sub(one.speed ?? speed);
    one.speed = speed;
    if (!one.takes) {
      // Not before settle() had the time to find out whether it is a cup.
      one.still = !moved && one.calm >= WAIT;
      return;
    }
    const wasStill = one.still && !moved && pocket.volume === one.shown;
    one.still = moveAir(pocket, { change, pose, last: one.last }, thicknessOf(pocket.liquid).damping, dt, gravity) && !moved;
    if (wasStill && one.still) return;
    this.refresh(one);
  }

  /** Finds the surface again, and tells when it looks different. */
  protected refresh(one: Held): void {
    const { pocket, pose, sorted, inside, seen } = one;
    const view = (one.view = { ...this.look(pocket, pose, sorted), inside });
    one.shown = pocket.volume;
    if (view.pose === seen.pose && view.inside === seen.inside && alike(view.surface, seen.surface)) return;
    one.seen = view;
    this.version++;
  }

  /** How far the other side of a cut is away from this one, and which piece it is. */
  private across(id: number, { key, middle }: Opening, pose: Pose): { gap: number; other: Held | null } {
    const here = toWorld(pose, ...middle), there = new THREE.Vector3();
    let gap = Infinity, other: Held | null = null;
    for (const [otherId, one] of this.held) {
      if (otherId === id || !one.pocket.openings.some((opening) => opening.key === key)) continue;
      const far = toWorld(one.pose, ...middle, there).distanceTo(here);
      if (far < gap) gap = far, other = one;
    }
    return { gap, other };
  }

  /** How far the surface stands above each point of an opening, all of it together, and where that is most. */
  private pressAt({ view: { surface, pose } }: Held, { points }: Opening): { press: number; deepest: number; at: THREE.Vector3 } {
    const p = new THREE.Vector3(), at = new THREE.Vector3();
    let press = 0, most = 0;
    for (let i = 0; i < points.length; i += 3) {
      const deep = -aboveSurface(surface, toWorld(pose, points[i]!, points[i + 1]!, points[i + 2]!, p).sub(pose.place)) - COAT;
      if (deep <= 0) continue;
      press += deep;
      if (deep > most) most = deep, at.copy(p).add(pose.place);
    }
    return { press, deepest: most, at };
  }

  /** Lets liquid from one half into the other while they touch, and lets all of it loose once it can get out. */
  private leak(id: number, one: Held, dt: number, gravity: number): void {
    const { pocket } = one, { pour } = thicknessOf(pocket.liquid);
    let rate = 0, from: THREE.Vector3 | null = null, twin: Held | null = null, most = 0, deep = 0;
    for (const opening of pocket.openings) {
      const { press, deepest, at } = this.pressAt(one, opening);
      if (press === 0) continue;
      const { gap, other } = this.across(id, opening, one.pose), flow = pour * press * GRAIN ** 2;
      if (gravity > 0 && other?.takes && gap < JOINED) {
        const above = levelAt(one, at) - levelAt(other, at), room = roomIn(other.pocket) - other.pocket.volume;
        const over = Math.min(4 * flow * dt, room, above * 0.1 * pocket.volume);
        if (over > 1e-6) {
          pocket.volume -= over;
          other.pocket.volume += over;
          one.still = other.still = false;
        }
      }
      const open = gravity > 0 ? THREE.MathUtils.smoothstep(gap, SHUT, APART) * flow : gap > PARTS ? SPILL / dt : 0;
      if (open === 0) continue;
      rate += open;
      if (open <= most) continue;
      most = open;
      deep = deepest;
      from = at.addScaledVector(outward(opening, one.pose), this.loose.gap);
      twin = other;
    }
    one.due = rate > 0 ? one.due + rate * dt : 0;
    if (!from || one.due < SPILL) return;
    const spills = gravity === 0 || this.standsAbove(one, deep) >= MUCH;
    if (spills && this.spilt > 0 && one !== this.twin && this.spilt + inWorld(pocket) / (HEAVY * this.loose.particle) > AT_ONCE) return;
    if (!spills || !this.spill(one, twin)) {
      const volume = Math.min(one.due, inWorld(pocket));
      // It waits. On the table, where `release` would put it, it would seem to have gone through the jelly.
      if (this.loose.count + volume / this.loose.particle + 1 > this.loose.level.most) return;
      pocket.volume -= volume / pocket.size ** 3;
      one.due = 0;
      this.release(this.names.indexOf(pocket.liquid), volume, from, speedAt(from, one));
    }
    this.onGush?.(from, Math.min(1, 5 * rate));
  }

  /** How much liquid there is in the uppermost layer of a pocket. */
  private standsAbove({ pocket: { points }, view: { surface, pose } }: Held, layer: number): number {
    const p = new THREE.Vector3();
    let count = 0;
    for (let i = 0; i < points.length; i += 3) {
      const above = aboveSurface(surface, toWorld(pose, points[i]!, points[i + 1]!, points[i + 2]!, p).sub(pose.place));
      if (above <= 0 && above > -layer) count++;
    }
    return count * SPECK;
  }

  /** Turns all liquid in a pocket into particles that lie where it is. Returns whether there was room for them. */
  private spill(one: Held, twin: Held | null): boolean {
    const { pocket, pose, last, view: { surface } } = one, p = new THREE.Vector3();
    const { particle, level: { most } } = this.loose, heavy = HEAVY * particle;
    let volume = inWorld(pocket), full = pocket, room = most - this.loose.count;
    if (this.sky) {
      const own = volume / heavy, others = twin?.takes ? inWorld(twin.pocket) / heavy : 0, fair = FAIR * most;
      this.loose.makeRoom(Math.min(own, fair) + Math.min(others, fair));
      // The other side of the cut needs as much for each drop.
      room = Math.floor(((most - this.loose.count) * own) / (own + others));
      // What does not fit is lost. Up here nobody counts it, and an opening that trickles for long looks wrong.
      if (own > room) (full = nextToCut(pocket, twin, room / own)), (volume = inWorld(full));
    }
    const wanted = Math.min(volume / heavy, room);
    if (room < 1 || (!this.sky && volume / wanted > HEAVIEST * particle)) return false;

    let found: ArrayLike<number> = this.loose.placesIn(full, pose, surface, wanted);
    // A last drop may lie between all of these.
    if (found.length === 0) found = [...pocket.openings[0]!.middle];
    const count = found.length / 3, kind = this.names.indexOf(pocket.liquid);
    if (this.sky) volume = Math.min(volume, HEAVIEST * particle * count);
    else if (volume / count > HEAVIEST * particle && 2 * volume > room * particle) return false;
    // Both halves of a jelly had the same liquid, which goes on as it was while they part.
    const drift = new THREE.Vector3();
    if (twin?.speed && one.speed) drift.copy(twin.speed).sub(one.speed).multiplyScalar(0.5);
    const shift = this.sky && twin ? this.towards(one, twin) : null;
    for (let i = 0; i < count; i++) {
      toWorld(pose, found[3 * i]!, found[3 * i + 1]!, found[3 * i + 2]!, p);
      const speed = speedAt(p, one).add(drift);
      // The step that comes begins where the walls were, and moves the liquid as well.
      toWorld(last, found[3 * i]!, found[3 * i + 1]!, found[3 * i + 2]!, p);
      if (shift) p.add(shift);
      this.release(kind, volume / count, p, speed);
    }
    this.spilt += count;
    this.twin = twin;
    pocket.volume = 0;
    Object.assign(one, { takes: false, still: false, due: 0, mix: 0, calm: 0, inside: new Inside(pocket, this.loose.level.scale) });
    return true;
  }

  /**
   * Half the way from an opening to that on the other side of the cut. In the sky both sides part so fast that their liquid
   * would never touch again. When both go so far, it meets in the middle and is drawn out between them.
   */
  private towards(one: Held, twin: Held): THREE.Vector3 | null {
    const shared = one.pocket.openings.find(({ key }) => twin.pocket.openings.some((other) => other.key === key));
    return shared ? toWorld(twin.pose, ...shared.middle).sub(toWorld(one.pose, ...shared.middle)).multiplyScalar(0.5).clampLength(0, WIDEST_LEAP) : null;
  }

  /** Finds the particles in each open pocket, and what of them the skin shows. */
  private survey(): void {
    const open = [...this.held.values()].filter(({ takes }) => !takes);
    this.loose.search(open, (k, volume, x, y, z) => {
      open[k]!.within = volume;
      open[k]!.middle.set(x, y, z);
    });
  }

  /** Follows the particles in a pocket, and takes them back when they lie still in it. */
  private settle(id: number, one: Held, dt: number, gravity: number): void {
    const { pocket, pose } = one;
    if (one.takes) {
      if (one.shown !== pocket.volume) this.refresh(one), (one.still = false);
      one.within = 0;
      if (!one.inside) return;
      one.mix -= dt / HAND_BACK;
      if (one.mix > 0) one.inside.fade(pose, one.view.surface, one.mix);
      else one.inside = null;
      one.view = { ...one.view, inside: one.inside };
      one.still = false;
      this.version++;
      return;
    }
    one.mix = Math.min(1, one.mix + dt / HAND_OVER);
    this.showInside(one);
    const { within, middle, mean } = one, rests = middle.distanceTo(mean.middle) < NEAR && Math.abs(within - mean.within) <= SAME * Math.max(within, this.loose.particle);
    one.calm = gravity > 0 && !this.sky && rests ? one.calm + dt : 0;
    const part = 1 - Math.exp(-dt / LATELY);
    mean.within += part * (within - mean.within);
    mean.middle.lerp(middle, part);
    if (one.calm < WAIT || !this.holds(id, one)) return;
    // The next step finds them in a pocket that takes them in.
    one.takes = true;
    Object.assign(pocket.air, levelAir());
  }

  /** Whether what is in an open pocket would stay in it with a level. */
  private holds(id: number, one: Held): boolean {
    const { pocket, pose, sorted, within } = one, level = Math.min(within, roomIn(pocket)), view = this.look({ ...pocket, volume: level, air: levelAir() }, pose, sorted);
    return pocket.openings.every((opening) => this.across(id, opening, pose).gap < SHUT || this.pressAt({ ...one, view }, opening).press === 0);
  }

  private showInside(one: Held): void {
    const { pocket, pose, view: { surface }, mix, within } = one, inside = (one.inside ??= new Inside(pocket, this.loose.level.scale));
    inside.fill(this.loose, pose, surface, mix);
    one.view = { pose, surface, full: Math.min(1, within / pocket.size ** 3 / SPECK / (pocket.points.length / 3)), inside };
  }
}

/** The volume of what a pocket holds, as large as it is in the world. */
/**
 * The part of a pocket that lies next to a cut. When there are not enough particles for all of it they have to lie as
 * close together there as ever: spread over the whole of it they would not hold together, and burst into crumbs.
 */
function nextToCut(pocket: Pocket, twin: Held | null, share: number): Pocket {
  const { points, openings, sides, volume } = pocket;
  const { side: { normal: { x, y, z }, reach } } = openings.find(({ key }) => twin?.pocket.openings.some((other) => other.key === key)) ?? openings[0]!;
  const depths = Float32Array.from({ length: points.length / 3 }, (_, i) => reach - x * points[3 * i]! - y * points[3 * i + 1]! - z * points[3 * i + 2]!).sort();
  const deep = depths[Math.floor(share * (depths.length - 1))]!;
  return { ...pocket, volume: volume * share, sides: [...sides, { normal: new THREE.Vector3(-x, -y, -z), reach: deep - reach }] };
}

const inWorld = ({ volume, size }: Pocket): number => volume * size ** 3;

/** The way out of an opening, of length 1. */
const outward = ({ side }: Opening, { back }: Pose): THREE.Vector3 => side.normal.clone().applyMatrix3(back.clone().transpose()).normalize();

export function placeOf(state: BodyState): Place {
  const pose = poseOf(state);
  return { id: state.id, pose, reach: reachOf(state, pose) };
}

/** Finds the pose only when somebody asks, since most pieces have nothing to do with liquid. */
function figureOf({ state, surface: { position }, mould, sides }: Body): Figure {
  let pose: Pose | null = null;
  return {
    id: state.id, size: state.size ?? 1, moved: state.velocity.some((v) => v !== 0), mould, sides, position,
    get pose() {
      return (pose ??= poseOf(state));
    },
    get reach() {
      return reachOf(state, this.pose);
    },
  };
}

const reaches = new WeakMap<BodyShape, number>();

/** How far a piece reaches from its middle, with some to spare for when it is stretched. */
export function reachOf({ shape, size = 1 }: BodyState, { middle: { x, y, z } }: Pose): number {
  const known = reaches.get(shape);
  if (known !== undefined) return size * known;
  const { lattice: { nodeRest } } = shape;
  let reach = 0;
  for (let i = 0; i < nodeRest.length; i += 3) reach = Math.max(reach, Math.hypot(nodeRest[i]! - x, nodeRest[i + 1]! - y, nodeRest[i + 2]! - z));
  reaches.set(shape, (reach = 1.1 * reach + GAP));
  return size * reach;
}

/** Whether nobody could tell two surfaces from each other. */
const alike = (a: Surface, b: Surface): boolean =>
  Math.abs(a.height - b.height) < CALM && a.slope.distanceTo(b.slope) < CALM && a.curve.every((c, k) => Math.abs(c - b.curve[k]!) < CALM);

function middleOf(points: ArrayLike<number>): Vec3 {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < points.length; i += 3) x += points[i]!, y += points[i + 1]!, z += points[i + 2]!;
  const share = 3 / points.length;
  return [x * share, y * share, z * share];
}

/** How high above the table the liquid stands over a place, if its level went on that far. */
const levelAt = ({ view: { surface: { slope, height }, pose: { place } } }: Held, { x, z }: THREE.Vector3): number =>
  place.y + (height - slope.x * (x - place.x) - slope.z * (z - place.z)) / Math.max(0.3, slope.y);
