import type { JellyArena } from "../arena";
import { EYE } from "../arena/feel";
import type { Flyer } from "../arena/flight";
import type { GameEvent, JellyId, Spot, Toss } from "../game/contract";
import type { Mode } from "./flow";
import type { Place, placesOf } from "./places";

/** Ids that the rules never use. The first one also says how the first jelly is turned, which the loading screen shows. */
const FIRST_ID = 900_310;
/** The jelly that starts a round, always the same, so that one knows it again. */
export const START = { mould: "pudding", flavour: "strawberry", liquid: "cherry" } as const;
/** The one of the day has the colour of the day. */
const DAYS = ["blueberry", "lime", "orange", "kiwi", "lychee", "clementine", "sunset"] as const;
const PASSING = { moulds: ["ring", "dome", "cube", "wheel"], flavours: ["lime", "orange", "blueberry", "kiwi", "clementine"] } as const;

/** What holds a jelly in its place: how hard, and how soon it is at rest there. */
const HOLD = 46, REST = 11;
/** How it stands: a little towards the eye. How hard it is turned there, and how soon it is at rest. */
const UP = [0, Math.cos(0.42), Math.sin(0.42)] as const, TURN = 30, STILL = 7;
/** Metres in a second of those that pass by, seconds between two of them, and how many there are at most. */
const SPEED = 0.9, BETWEEN = 3.4, MOST = 3;
/** The heights at which they pass, which are free of the name and of the jelly that waits. */
const LANES = [0.8, -0.86, 0.05];

interface Held {
  readonly role: Mode | "passing";
  at: Spot;
  /** Of one that passes. */
  readonly speed: number;
  /** So that not all bob together. */
  readonly phase: number;
  /** When it came. */
  readonly since: number;
  /** It was not thrown but is just there, so it does not move at first. */
  still: boolean;
}

/**
 * The jellies on the title and after a round. Gravity stays on, and they are held up against it, so that letting go is
 * all it takes to start: everything falls out of the picture, and what was cut falls with it.
 */
export class Lobby {
  private readonly held = new Map<JellyId, Held>();
  private nextId = FIRST_ID;
  /** The one that was cut to start a round. */
  private opened: JellyId | null = null;
  private clock = 0;
  private arenaTime = 0;
  private passes = false;
  private nextPass = 0;
  private lane = 0;

  constructor(private readonly arena: JellyArena) {}

  /** Puts out the jelly to be cut. `isThere` if it is not to come up from below, `daily` with the one of the day. */
  open({ start, day }: ReturnType<typeof placesOf>, { isThere = false, daily = false, passing = false } = {}): void {
    this.leave();
    this.toss("main", start, START, isThere);
    if (daily) this.toss("daily", day, { mould: "cube", flavour: DAYS[new Date().getDay()]!, liquid: null }, isThere);
    // The first toss ends the rehearsal of the arena, and that sets its clock back.
    this.arenaTime = this.arena.time;
    this.passes = passing;
    this.nextPass = this.clock + 0.4;
  }

  /** The window has another shape. */
  move({ start, day }: ReturnType<typeof placesOf>): void {
    for (const one of this.held.values()) if (one.role !== "passing") one.at = (one.role === "main" ? start : day).at;
  }

  /** Lets go of everything. */
  leave(): void {
    this.held.clear();
    this.passes = false;
  }

  /** Sends off everything that flies, so fast in metres in a second, but not what was cut to start a round. */
  sweep(speed: number): void {
    for (const { state, jelly: { toss: { id } } } of this.arena.pieces.values()) {
      if (id === this.opened) continue;
      const aside = 0.4 * speed * Math.sign(state.middle[0]);
      this.arena.flight.push(state, (_x, _y, _z, v, i) => ((v[i]! += aside), (v[i + 1]! -= speed)));
    }
  }

  /** Which of the jellies that start a round is nearest. */
  nearest({ x, y }: Spot): Mode {
    const far = (role: Mode) => {
      const at = this.where(role);
      return at ? Math.hypot(at.x - x, at.y - y) : Infinity;
    };
    return far("daily") < far("main") ? "daily" : "main";
  }

  /** Where the jelly that starts a round is now, for a stroke that nobody has to make by hand. */
  where(role: Mode): Spot | null {
    for (const [id, held] of this.held) {
      const piece = held.role === role && this.pieceOf(id);
      if (!piece) continue;
      const [x, y, z] = piece.state.middle, near = EYE / (EYE - z);
      return { x: x * near, y: y * near };
    }
    return null;
  }

  /** Call it after each step of the arena. Returns the round that a cut has started. */
  step(events: readonly GameEvent[]): Mode | null {
    let cut: Mode | null = null;
    for (const event of events) {
      if (event.kind !== "cut" && event.kind !== "lost") continue;
      const held = this.held.get(event.id);
      this.held.delete(event.id);
      if (!held || event.kind !== "cut") continue;
      this.opened = event.id;
      cut ??= held.role === "daily" ? "daily" : "main";
    }
    const dt = this.arena.time - this.arenaTime;
    this.arenaTime = this.arena.time;
    this.clock += dt;
    if (this.passes) this.pass();
    for (const [id, held] of this.held) this.hold(id, held, dt);
    return cut;
  }

  private pieceOf(id: JellyId) {
    for (const piece of this.arena.pieces.values()) if (piece.jelly.toss.id === id) return piece;
    return null;
  }

  private hold(id: JellyId, held: Held, dt: number): void {
    const piece = this.pieceOf(id);
    if (!piece) return;
    const { state } = piece, { middle: [x, y, z], drift: [vx, vy] } = state, time = this.clock - held.since;
    // It can fly in another layer, and has to seem to be in its place.
    const far = (EYE - z) / EYE;
    const bob = 0.07 * Math.sin(1.7 * time + held.phase);
    const ax = held.role === "passing" ? 3 * (held.speed - vx) : HOLD * (held.at.x * far - x) - REST * vx;
    const ay = HOLD * (held.at.y * far + bob - y) - REST * vy + state.fall;
    if (held.still) {
      held.still = false;
      this.arena.flight.push(state, (_x, _y, _z, v, i) => v.fill(0, i, i + 3));
    } else if (held.role === "passing") this.arena.flight.push(state, (_x, _y, _z, v, i) => ((v[i]! += ax * dt), (v[i + 1]! += ay * dt)));
    else {
      const [tx, ty, tz] = uprightPull(state);
      this.arena.flight.push(state, (px, py, pz, v, i) => {
        const [rx, ry, rz] = [px - x, py - y, pz - z];
        v[i]! += (ax + ty * rz - tz * ry) * dt;
        v[i + 1]! += (ay + tz * rx - tx * rz) * dt;
        v[i + 2]! += (tx * ry - ty * rx) * dt;
      });
    }
  }

  private toss(role: Held["role"], { at, size }: Place, look: Pick<Toss, "mould" | "flavour" | "liquid">, isThere: boolean, speed = 0): void {
    const id = this.nextId++, from = isThere ? at : { x: at.x, y: -this.arena.half.y - 1.3 * size };
    // It is thrown up nearly as high as it is to be, and caught there.
    const peak = speed ? { x: at.x + 0.001 * speed, y: at.y + 0.01 } : { x: at.x, y: Math.max(from.y + 0.01, at.y) };
    this.held.set(id, { role, at, speed, phase: isThere ? 0 : id, since: this.clock, still: isThere && !speed });
    this.arena.do({ kind: "toss", toss: { id, ...look, size, from: speed ? at : from, peak, spin: speed ? 0.12 : 0, hazard: false, delay: 0 } });
  }

  /** Now and then one more drifts through the picture. */
  private pass(): void {
    if (this.clock < this.nextPass || [...this.held.values()].filter(({ role }) => role === "passing").length >= MOST) return;
    this.nextPass = this.clock + BETWEEN;
    const i = this.lane++, { moulds, flavours } = PASSING, { half } = this.arena, size = 0.62, side = i % 2 ? 1 : -1;
    const at = { x: side * (half.x + 1.1 * size), y: LANES[i % LANES.length]! * half.y };
    this.toss("passing", { at, size }, { mould: moulds[i % moulds.length]!, flavour: flavours[i % flavours.length]!, liquid: null }, true, -side * SPEED);
  }
}

/** How fast it has to begin to turn, and around what, so that it stands upright and at rest. */
function uprightPull({ position: p, velocity: v, middle: [x, y, z], drift: [vx, vy, vz], shape: { lattice: { nodeRest } } }: Flyer): [number, number, number] {
  let [ux, uy, uz, lx, ly, lz, all, mean] = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 1; i < nodeRest.length; i += 3) mean += (3 * nodeRest[i]!) / nodeRest.length;
  for (let i = 0; i < p.length; i += 3) {
    const [rx, ry, rz] = [p[i]! - x, p[i + 1]! - y, p[i + 2]! - z], [wx, wy, wz] = [v[i]! - vx, v[i + 1]! - vy, v[i + 2]! - vz], high = nodeRest[i + 1]! - mean;
    (ux += rx * high), (uy += ry * high), (uz += rz * high);
    (lx += ry * wz - rz * wy), (ly += rz * wx - rx * wz), (lz += rx * wy - ry * wx);
    all += (rx * rx + ry * ry + rz * rz) * (2 / 3);
  }
  const long = Math.hypot(ux, uy, uz) || 1, [a, b, c] = [ux / long, uy / long, uz / long], [q, r, s] = UP;
  return [TURN * (b * s - c * r) - (STILL * lx) / all, TURN * (c * q - a * s) - (STILL * ly) / all, TURN * (a * r - b * q) - (STILL * lz) / all];
}
