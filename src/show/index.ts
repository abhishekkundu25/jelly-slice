import * as THREE from "three";
import type { GameEvent, Listener, LiquidId, Spot } from "../game/contract";
import { FLAVOURS, LIQUIDS, Spark, type Landing, type Sky } from "../render";
import { CLEAN } from "../game/tuning";
import * as feel from "./feel";
import { Trail } from "./trail";

type Cut = Extract<GameEvent, { kind: "cut" }>;
type Rgb = readonly [number, number, number];

const GOLD: Rgb = [1, 0.78, 0.28], EMBER: Rgb = [1, 0.32, 0.1], ROSE: Rgb = [1, 0.36, 0.5], AIR: Rgb = [0.45, 0.95, 1], WHITE: Rgb = [1, 1, 1];
const clamp = (x: number): number => Math.max(0, Math.min(1, x));
/** What is left of something after `dt` seconds that fades so fast. */
const fade = (rate: number, dt: number): number => Math.exp(-rate * dt);

const dim = (light: THREE.Color, rate: number, dt: number): void => void light.multiplyScalar(light.r + light.g + light.b > 0.01 ? fade(rate, dt) : 0);

/** The colour of a flavour or a liquid as the screen shows it, bright enough for a light. */
const COLORS = new Map<string, Rgb>([...FLAVOURS, ...LIQUIDS].map(({ id, swatch }) => {
  const { h, s, l } = new THREE.Color(swatch).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  const { r, g, b } = new THREE.Color().setHSL(h, Math.min(1, s * 1.15), Math.max(0.56, l), THREE.SRGBColorSpace).getRGB(new THREE.Color(), THREE.SRGBColorSpace);
  return [id, [r, g, b]];
}));
const colorOf = (liquid: LiquidId | null, flavour: string): Rgb => COLORS.get(liquid ?? flavour) ?? WHITE;

/** Turns what happens in the game into light, and moves the eye. It only listens. */
export class Show implements Listener {
  /** No drifting, shaking or pushing of the picture, for those whom that makes sick. */
  still = false;
  /** Real seconds into a round at which the best one so far has ended, or null. The rim of the world flashes gold there. */
  record: number | null = null;
  private readonly trail = new Trail();
  private heat = 0;
  /** The heat of the trail, and the jellies in the stroke. */
  private bladeHeat = 0;
  private line = 0;
  private isCalm = false;
  private ending = 0;
  private shake = 0;
  private readonly speed = new THREE.Vector3();
  private readonly pulled = new THREE.Vector2();
  private clock = 0;
  /** Seconds in this round, or null between two of them. */
  private round: number | null = null;
  private hearts = Infinity;
  /** Jellies that the star would catch, and seconds until nothing sinks into the world any more. */
  private hold = 0;
  private plunges = 0;
  private blow = 0;
  /** Points of the trail to be drawn. */
  private drawn = 0;
  private breath = 0;
  /** Where the last cut was, and where those of this stroke were. */
  private last: Spot = { x: 0, y: 0 };
  private spots: Spot[] = [];

  constructor(private readonly sky: Sky) {}

  /** The blade, as the hand moves it. Call it before the picture is drawn, and it is in that picture. */
  stroke(phase: "start" | "move" | "end", at: Spot): void {
    const { trail } = this;
    if (phase === "start") {
      trail.start(at);
      this.line = 0;
      this.spots = [];
    } else {
      trail.move(at);
      if (phase === "end") trail.end();
    }
  }

  /** What has happened. With `dt` above 0 it also goes on by so many real seconds, and `world` is the time of the arena. */
  hear(events: readonly GameEvent[], dt: number, world = this.sky.lights.worldTime): void {
    const { lights } = this.sky, step = Math.min(dt, 1 / 20);
    lights.worldTime = world;
    // The blade first, because the light of a cut follows it.
    if (step > 0) {
      lights.time += step;
      this.drawn = this.trail.update(step);
    }
    for (const event of events) this.tell(event, events);
    if (step > 0) this.go(step);
  }

  private tell(event: GameEvent, all: readonly GameEvent[]): void {
    const { sky: { mood, lights, half } } = this;
    switch (event.kind) {
      case "cut":
        return this.cut(event);
      case "combo":
        this.line = Math.max(this.line, event.count);
        if (event.count >= 3) {
          this.thread(event.count === 3 ? 3 : 2);
          this.great(event.at, Math.min(1, 0.45 + 0.15 * event.count));
        }
        return;
      case "awake":
        this.sky.wake(event.id);
        return;
      case "touch":
        // A cut in the same frame says it better.
        if (!all.some((other) => other.kind === "cut" && other.id === event.id)) this.touch(event.at);
        return;
      case "burst":
        this.burst(event.at, colorOf(event.liquid, event.flavour));
        return;
      case "gush": {
        const color = colorOf(event.liquid, "");
        if (Math.random() < 0.25 + 0.3 * event.strength) this.bead(event.at, color, 1.6, 0.7);
        return;
      }
      case "heat":
        this.heat = event.level;
        return;
      case "hold":
        this.hold = Math.min(5, event.count);
        return;
      case "rush":
        this.hold = 0;
        this.ending = event.phase === "ending" ? this.clock : 0;
        if (event.phase === "start") {
          this.isCalm = true;
          this.push(feel.PUSH.rush);
          lights.add({ kind: Spark.Ring, ...this.last, size: 2.4 * half.y, life: 1.5, color: AIR, power: 0.7 });
          lights.add({ kind: Spark.Ring, ...this.last, size: 1.5 * half.y, life: 1.2, color: WHITE, power: 0.35, wait: 0.12 });
        } else if (event.phase === "end") {
          this.isCalm = false;
          mood.bang = 1;
          this.plunges = feel.LANDING.lasts;
          this.push(feel.PUSH.bang);
          this.throwEye(feel.SHAKE.bang);
          lights.add({ kind: Spark.Ring, x: 0, y: -1.1 * half.y, size: 2.6 * half.y, life: 0.7, color: [0.5, 0.65, 1], power: 0.8 });
        }
        return;
      case "miss":
        this.hearts = event.left;
        mood.gloom = Math.max(mood.gloom, feel.GLOOM.miss);
        this.throwEye(feel.SHAKE.miss);
        lights.add({ kind: Spark.Gloom, x: event.at.x, y: Math.max(event.at.y, -half.y), size: 1.7, life: 0.6, color: ROSE, power: 0.7 });
        return;
      case "ouch":
        this.hearts = event.left;
        this.ouch(event.at);
        return;
      case "heart":
        this.hearts = event.left;
        lights.add({ kind: Spark.Ring, ...event.at, size: 2, life: 0.8, color: ROSE, power: 0.9 });
        this.glints(event.at, ROSE, 12, 6);
        this.breathe(event.at, 3, ROSE, 0.5);
        return;
      case "round":
        this.round = event.phase === "start" ? 0 : null;
        this.hold = 0;
        if (event.phase === "start") {
          this.hearts = Infinity;
          this.heat = mood.gloom = this.shake = this.plunges = 0;
          this.isCalm = false;
        }
        return;
    }
  }

  private cut({ at, nick, parts, whole, depth, liquid, spills, flavour, speed, hazard }: Cut): void {
    this.trail.clear();
    if (hazard) return;
    const { lights, mood } = this.sky, color = colorOf(spills ? liquid : null, flavour), { x: ux, y: uy } = this.way(), much = Math.sqrt(clamp(whole));
    const isClean = depth === 1 && Math.min(...parts) >= CLEAN.share * whole;
    this.last = nick;
    if (depth === 1) this.spots.push(nick);
    if (Math.hypot(at.x - nick.x, at.y - nick.y) > feel.NICK.far) {
      // The blade went by and still cut. One bow of light leads from it to where that is.
      lights.add({ kind: Spark.Arc, ...at, dx: nick.x - at.x, dy: nick.y - at.y, size: 0.055, life: feel.NICK.life, color: [0.75, 0.8, 1] });
      lights.add({ kind: Spark.Star, ...nick, size: 0.34, life: 0.12, color });
    } else {
      const long = 0.55 + 0.85 * much;
      lights.add({ kind: Spark.Flash, x: nick.x - ux * long, y: nick.y - uy * long, dx: 2 * ux * long, dy: 2 * uy * long, size: 0.16 + 0.1 * much, life: feel.FLASH, color });
    }
    const many = Math.round((feel.BEADS.least + (feel.BEADS.most - feel.BEADS.least) * much) * (liquid && !spills ? 0.5 : 1));
    for (let i = 0; i < many; i++) {
      const along = (2 * Math.random() - 1) * 0.75 * much, side = i % 2 ? 1 : -1, out = 1 + 3.2 * Math.random() ** 2, drawn = 0.05 * speed * Math.random();
      this.drop({ x: nick.x + ux * along, y: nick.y + uy * along }, -uy * side * out + ux * drawn, ux * side * out + uy * drawn, color);
    }
    this.breathe(nick, 1.3 + 1.5 * much, color, 0.13 + 0.10 * much);
    mood.lamps[1]!.at.set(nick.x, nick.y, 1.1);
    mood.lamps[1]!.color.setRGB(...color, THREE.SRGBColorSpace).multiplyScalar(0.35 + 0.4 * much);
    if (isClean) {
      // Gold at both ends of the face, which runs out along it. In the middle there is the liquid.
      const { size, fast, life, star, stays } = feel.CLEAN;
      for (const way of [1, -1]) {
        const end = { x: nick.x + 0.95 * way * much * ux, y: nick.y + 0.95 * way * much * uy };
        lights.add({ kind: Spark.Glint, ...end, dx: ux * way * fast, dy: uy * way * fast, size, life, color: GOLD });
        lights.add({ kind: Spark.Star, ...end, size: star, life: stays, color: GOLD });
      }
    }
    if (flavour === "sunset") {
      this.glints(nick, GOLD, 26, 9);
      this.great(nick, 1);
    }
  }

  /** The blade is over a jelly and will cut it, or not. The jelly feels that at once. */
  private touch(at: Spot): void {
    const { size, life, lamp } = feel.TOUCH, { lights, mood } = this.sky, [, , light] = mood.lamps;
    lights.add({ kind: Spark.Star, ...at, size, life, color: [0.7, 0.85, 1] });
    light!.at.set(at.x, at.y, 0.9);
    light!.color.setRGB(lamp, 1.1 * lamp, 1.3 * lamp);
  }

  /** The hazard bursts. */
  private ouch(at: Spot): void {
    const { mood, lights } = this.sky;
    mood.gloom = feel.GLOOM.ouch;
    this.throwEye(feel.SHAKE.ouch);
    lights.add({ kind: Spark.Gloom, ...at, size: 3.4, life: 0.75, color: EMBER });
    lights.add({ kind: Spark.Ring, ...at, size: 4.6, life: 0.4, color: EMBER });
    this.glints(at, EMBER, 22, 11);
    this.breathe(at, 3.4, EMBER, 0.6);
  }

  /** A long line, a rare catch: light that takes its time. */
  private great(at: Spot, much: number): void {
    const { lights } = this.sky, color: Rgb = [1, 0.86, 0.6];
    this.push(feel.PUSH.great * much);
    lights.add({ kind: Spark.Ring, ...at, size: 1.6 + 2.6 * much, life: 0.6 + 0.5 * much, color, power: 0.34 * much });
    this.glints(at, color, Math.round(14 * much), 7);
    this.breathe(at, 3 + 2.4 * much, color, 0.3 * much);
  }

  /** A golden thread through the last jellies of a line, which stays a little longer than the blade. */
  private thread(many: number): void {
    const spots = this.spots.slice(-many), color = GOLD;
    for (let i = 1; i < spots.length; i++) {
      const a = spots[i - 1]!, b = spots[i]!, dx = b.x - a.x, dy = b.y - a.y;
      this.sky.lights.add({ kind: Spark.Flash, x: a.x - 0.12 * dx, y: a.y - 0.12 * dy, dx: 1.24 * dx, dy: 1.24 * dy, size: 0.24, life: 0.75, color });
    }
    for (const spot of spots) this.glints(spot, color, 7, 4);
  }

  /** A piece sinks into the world, which splashes and shines where that is. */
  private land({ x, y, reach, flavour }: Landing): void {
    const { blows } = this.sky.mood, color = colorOf(null, flavour), { power, drops, up } = feel.LANDING, much = Math.min(1.3, 0.35 + reach);
    // What comes down near to another one adds to its light.
    const near = blows.find((one) => Math.abs(one.x - x) < 0.6 && one.y + one.z + one.w > 0.05), one = near ?? blows[(this.blow = (this.blow + 1) % blows.length)]!;
    // Without what is white in them, or many colours together would only be pale.
    const { r, g, b } = new THREE.Color().setRGB(...color, THREE.SRGBColorSpace), pale = 0.75 * Math.min(r, g, b), light = (now: number, more: number) => Math.min(1.5, (near ? now : 0) + power * much * (0.05 + more - pale));
    one.set(near ? (one.x + x) / 2 : x, light(one.y, r), light(one.z, g), light(one.w, b));
    for (let i = 0; i < drops; i++) this.drop({ x: x + (Math.random() - 0.5) * reach, y: y - 0.4 * reach }, (Math.random() - 0.5) * 3.5, up * (0.5 + 0.7 * Math.random()), color, 0.9);
  }

  private glints(at: Spot, color: Rgb, many: number, fast: number): void {
    for (let i = 0; i < many; i++) {
      const angle = (6.283 * (i + Math.random())) / many, v = fast * (0.5 + Math.random());
      this.sky.lights.add({ kind: Spark.Glint, ...at, dx: v * Math.cos(angle), dy: v * Math.sin(angle), size: 0.025 + 0.02 * Math.random(), life: 0.4 + 0.5 * Math.random(), color, fall: this.isCalm ? 0 : 1.5 });
    }
  }

  /** A piece that is too small to be cut is nothing but drops then. */
  private burst(at: Spot, color: Rgb): void {
    const { lights } = this.sky;
    for (let i = 0; i < 7; i++) this.bead(at, color, 4, 0.6);
    lights.add({ kind: Spark.Star, ...at, size: 0.4, life: 0.12, color });
  }

  private bead(at: Spot, color: Rgb, fast: number, life: number): void {
    const angle = 6.283 * Math.random(), v = fast * (0.4 + Math.random());
    this.drop(at, v * Math.cos(angle), v * Math.sin(angle), color, life);
  }

  private drop({ x, y }: Spot, dx: number, dy: number, color: Rgb, life = 0.8): void {
    this.sky.lights.add({ kind: Spark.Bead, x, y, dx, dy, size: 0.018 + 0.050 * Math.random() ** 3, life: life * (0.6 + 0.8 * Math.random()), color, fall: this.isCalm ? 0 : feel.BEADS.fall });
  }

  /** Light behind the jelly, for a moment. */
  private breathe(at: Spot, reach: number, color: Rgb, power: number): void {
    const { breaths } = this.sky.mood, one = breaths[(this.breath = (this.breath + 1) % breaths.length)]!;
    one.at.set(at.x, at.y);
    one.reach = reach;
    one.color.setRGB(...color, THREE.SRGBColorSpace).multiplyScalar(power);
  }

  private push(metres: number): void {
    if (!this.still) this.speed.z += metres * 9;
  }

  private throwEye(far: number): void {
    if (!this.still) this.shake = Math.max(this.shake, far);
  }

  /** Which way the blade goes. */
  private way(): Spot {
    const { points } = this.trail, x = points[0]! - points[24]!, y = points[1]! - points[25]!, long = Math.hypot(x, y);
    return long > 1e-3 ? { x: x / long, y: y / long } : { x: 1, y: 0 };
  }

  private go(dt: number): void {
    const { trail, sky: { mood, lights, half }, still } = this;
    this.clock += dt;
    mood.clock = this.clock;

    const count = this.drawn, fast = clamp(trail.speed / feel.BLADE.fastest);
    const hot = Math.max(0.55 * fast, clamp(this.line / feel.HOTTEST)) * (trail.down ? 1 : 0.8);
    this.bladeHeat += (hot - this.bladeHeat) * (1 - fade(hot > this.bladeHeat ? feel.HEATING : feel.COOLING, dt));
    lights.heat = this.bladeHeat;
    lights.width = (feel.BLADE.slow + (feel.BLADE.fast - feel.BLADE.slow) * fast + feel.BLADE.combo * clamp(this.line / feel.HOTTEST)) * (half.y > half.x ? feel.UPRIGHT : 1);
    lights.setTrail(trail.points, count);

    const [blade, flash, touched] = mood.lamps, { tip } = trail;
    if (tip && count > 0) blade!.at.set(tip.x, tip.y, 1);
    blade!.color.setRGB(0.30, 0.42, 0.75).lerp(new THREE.Color(1, 0.55, 0.3), this.bladeHeat).multiplyScalar(count > 0 ? 0.25 + 0.9 * fast : 0);
    dim(flash!.color, 9, dt);
    dim(touched!.color, 10, dt);
    for (const { color } of mood.breaths) dim(color, 3 / feel.BREATH, dt);
    mood.lit.copy(mood.breaths[this.breath]!.color).multiplyScalar(0.022);

    mood.heat += (this.heat - mood.heat) * (1 - fade(0.8, dt));
    const calm = this.isCalm ? 1 - (this.ending ? 0.14 * (0.5 - 0.5 * Math.cos((this.clock - this.ending) * 9)) : 0) : 0;
    mood.calm += (calm - mood.calm) * (1 - fade(3 / (this.isCalm ? feel.RISE : feel.FALL), dt));
    mood.bang = Math.max(0, mood.bang - dt / feel.BANG);
    mood.gloom = mood.gloom * fade(feel.GLOOM.clears * (mood.gloom > 0.5 ? 1 : 2), dt) - 0.02 * dt;
    if (mood.gloom < 0.01) mood.gloom = 0;
    this.keepWorld(dt);
    this.moveEye(dt, still);
  }

  /** What the rim of the world shows. */
  private keepWorld(dt: number): void {
    const { mood, landings } = this.sky, { clock } = this;
    this.plunges = Math.max(0, this.plunges - dt);
    mood.plunge = this.plunges > 0;
    for (const landing of landings.splice(0)) this.land(landing);
    const left = fade(feel.LANDING.fades, dt);
    for (const one of mood.blows) one.set(one.x, one.y * left, one.z * left, one.w * left);
    mood.hold += (this.hold - mood.hold) * (1 - fade(feel.HOLD, dt));

    // Two strokes close to each other, and a rest.
    const beat = (clock * feel.HEART.rate) % 1, isLast = this.round !== null && this.hearts === 1 && !this.isCalm;
    const wanted = isLast ? feel.HEART.power * Math.max(Math.exp(-9 * beat), beat > 0.24 ? 0.7 * Math.exp(-8 * (beat - 0.24)) : 0) : 0;
    mood.beat += (wanted - mood.beat) * (1 - fade(26, dt));

    mood.gold = Math.max(0, mood.gold - dt / feel.GOLD);
    if (this.round === null) return;
    const before = this.round;
    this.round += dt;
    if (this.record !== null && before < this.record && this.round >= this.record) mood.gold = 1;
  }

  private moveEye(dt: number, still: boolean): void {
    const { mood } = this.sky, { tip, down } = this.trail, { clock, pulled } = this;
    const pull = 1 - fade(feel.FOLLOW, dt);
    pulled.x += ((tip && down ? tip.x : 0) - pulled.x) * pull;
    pulled.y += ((tip && down ? tip.y : 0) - pulled.y) * pull;
    this.speed.z += (-feel.SPRING * mood.push - feel.BRAKE * this.speed.z) * dt;
    mood.push = still ? 0 : mood.push + this.speed.z * dt;
    this.shake *= fade(feel.SHAKE.calms, dt);
    if (still) mood.eye.set(0, 0);
    else {
      mood.eye.set(
        feel.DRIFT * Math.sin(0.31 * clock) + feel.PULL * 12 * pulled.x + this.shake * Math.sin(47 * clock),
        feel.DRIFT * Math.sin(0.23 * clock + 1) + feel.PULL * 8 * pulled.y + this.shake * Math.sin(39 * clock + 2),
      );
    }
    // Stars fly past when the world gets its weight back, and drift up while it has none.
    mood.streak.set(0, still ? 0 : 2.6 * mood.bang ** 2);
  }
}
