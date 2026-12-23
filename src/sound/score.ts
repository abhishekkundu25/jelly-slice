import { clamp, type Random } from "../audio/dsp";
import type { GameEvent, Spot } from "../game/contract";
import { unit, type Output, type Part } from "./mix";
import { random } from "./random";
import { pitch, Song } from "./song";
import { liquid, mix, pulse, touch } from "./tuning";

type Cut = Extract<GameEvent, { kind: "cut" }>;
type Tossed = Extract<GameEvent, { kind: "tossed" }>;
const pan = ({ x }: Spot) => mix.panLimit * Math.tanh(x / mix.panWidth);
const pace = (speed: number) => Math.sqrt(unit(speed / touch.fast));

export class Score {
  private readonly song: Song;
  private readonly r: Random;
  private readonly flying = new Map<number, Tossed>();
  private phase: "ready" | "start" | "over" = "ready";
  private best = 0;
  private record = false;
  private clean = false;
  private whiff?: { stroke: number; side: number; speed: number; after: number };
  private streak = 0;
  private first = 0;
  private line = 0;
  private noteAt = -Infinity;
  private burrUntil = -Infinity;
  private stepAfter = -Infinity;
  private pickup = -Infinity;
  private fall?: { start: number; jellies: number; hits: number; mass: number; last?: number };
  private last = -Infinity;
  private stroke = -1;
  private fast = 0;
  private charged = false;
  private caught = 0;
  private pour = -Infinity;
  private splash = -Infinity;
  private hurt = -Infinity;
  private contact = -Infinity;
  private popped = -Infinity;
  private hitCrumb = false;
  private reply = -Infinity;
  private lastSnap = -Infinity;
  private crowd = 0;

  constructor(private readonly out: Output, seed: number) {
    this.song = new Song(out, random(seed));
    this.r = random(seed ^ 0x536c6963);
  }

  title(time: number) {
    this.phrase(time, pulse.title, 15 / pulse.bpm, mix.chime);
  }

  button(time: number) {
    this.out.play("note", time, mix.button, pitch(this.r() < 0.5 ? 7 : 9), 0, 3);
  }

  private phrase(time: number, notes: number[], spacing: number, gain: number, side = 0, part?: Part) {
    for (let i = 0; i < notes.length; i++) {
      const end = i === notes.length - 1;
      this.out.play(end && part !== "count" ? "ring" : "note", time + i * spacing, gain * (end ? 1 : 0.86),
        pitch(notes[i]), side + 0.09 * (i % 2 ? -1 : 1), 4, part);
    }
  }

  private reset(time: number) {
    this.out.quiet(time);
    this.flying.clear();
    this.fall = undefined;
    this.hitCrumb = false;
    this.popped = this.pickup = this.burrUntil = this.stepAfter = this.contact = this.reply = -Infinity;
    this.pour = this.splash = this.hurt = this.lastSnap = -Infinity;
    this.breakChain();
    this.fast = this.crowd = this.caught = 0;
    this.charged = this.record = false;
    this.whiff = undefined;
    this.song.begin(time);
  }

  private cut(e: Cut, time: number, ouch: boolean) {
    if (this.whiff?.stroke === e.stroke) this.whiff = undefined;
    const side = pan(e.nick);
    if (e.hazard) {
      if (ouch) this.out.play("warning", time, mix.warn, touch.stingSpeed, side, 5);
      else {
        this.hitCrumb = true;
        this.out.play("crumble", time, mix.crumble, 1, side, 1);
      }
      return;
    }
    const kind = e.spills && e.liquid ? e.liquid : "plain";
    const speed = pace(e.speed);
    const size = clamp((this.flying.get(e.id)?.size ?? 1) * Math.cbrt(e.whole), touch.minSize, touch.maxSize);
    const share = Math.min(e.parts[0], e.parts[1]) / Math.max(0.001, e.whole);
    const center = unit(2 * share);
    const grazed = 1 - unit(center / (2 * touch.graze));
    const high = Math.tanh(e.nick.y / 2);
    const small = size ** touch.sizePitch * (1 + touch.lift * grazed);
    const edge = (touch.edge + touch.speedPitch * speed + touch.heightPitch * high + touch.spread * this.r()) * small ** 0.53;
    const weight = small * (1 + (this.r() - 0.5) * touch.weightSpread) * liquid[kind].weight;
    this.crowd = 1 + this.crowd * Math.exp((this.lastSnap - time) / touch.pileup);
    this.lastSnap = time;
    const penalty = time < this.burrUntil;
    const level = (penalty ? mix.underBurr : 1) * (1 - touch.speedGain * (1 - speed)) * (1 - touch.centerGain * (1 - center)) / Math.sqrt(this.crowd);
    const floating = this.song.floating;
    this.out.play(kind, time, level * mix.snap * (floating ? mix.floatSkin : 1), edge, side, 5);
    const body = mix.body * (1 - touch.thin * grazed) * (floating ? mix.floatWeight : Math.sqrt(size));
    this.out.play(kind === "plain" ? "dry" : "body", time + touch.bodyDelay, level * body, weight, side, 3);

    if (penalty) return;
    this.note(e, kind, time, side, grazed, share >= touch.clean);
    if (time - this.hurt > 0.27) this.out.duck(time, false);
  }

  private note(e: Cut, kind: keyof typeof liquid, time: number, side: number, grazed: number, centered: boolean) {
    const cleanRun = e.depth === 1 && this.clean && centered;
    const run = this.song.floating || cleanRun || e.stroke === this.stroke || e.time - this.last <= pulse.chain;
    this.streak = run && this.last !== -Infinity ? this.streak + 1 : 0;
    if (e.depth === 1) this.clean = centered;
    this.line = e.stroke === this.stroke && e.time - this.last <= pulse.chain ? this.line + 1 : 1;
    this.stroke = e.stroke;
    this.last = e.time;
    if (!this.streak) this.first = liquid[kind].start;

    // Leave the skin at the hit. Only the tuned part waits its turn.
    if (time < this.reply) this.out.cancel("reply", time);
    if (this.line === 3) this.out.cancel("meter", time);
    const aligned = this.song.align(time);
    const at = this.line > 1 ? Math.min(time + pulse.latest, Math.max(aligned, this.noteAt + pulse.steps)) : aligned;
    this.noteAt = at;
    // Fade a second octave in underneath long runs so that they can keep climbing.
    const degree = this.first + this.streak;
    const step = degree < 7 ? degree : 7 + (degree - 7) % 5;
    const n = pulse.scale[(step + 3) % 5] + 12 * (Math.floor((step + 3) / 5) - 1);
    const blend = Math.max(0, n - 12) * Math.PI / 24;
    const floating = this.song.floating;
    const depth = 1 - touch.depthGain * (1 - unit(e.depth / touch.depth));
    // The previous tears decay while the note waits. Let the top of a run come back up.
    const overlap = 1 + (this.crowd - 1) * Math.exp((time - at) / touch.pileup);
    const gain = (floating ? mix.ring : mix.note) * depth * (1 - touch.thin * grazed) / overlap ** touch.noteDuck;
    const voice = floating ? "ring" : "note";
    this.out.play(voice, at, gain * Math.cos(blend), pitch(n), side, 4, "run");
    if (blend) this.out.play(voice, at, gain * Math.sin(blend), pitch(n - 12), side, 4, "run");
    if (e.depth === 1 && centered && at + pulse.replyDelay - this.reply >= pulse.replyGap) {
      this.reply = at + pulse.replyDelay;
      const octave = pitch(blend > Math.PI / 4 ? n : n + 12);
      this.out.play("note", this.reply, mix.reply / Math.sqrt(this.crowd), octave, side, 3, "reply");
    }
  }

  private land(time: number, cuts: number) {
    this.pickup = time + pulse.afterDrop;
    this.song.wait(time);
    const out = this.out;
    out.cancel("water", time);
    out.play("fall", time, mix.fall, 1, 0, 5);
    if (cuts <= 0) return;

    const mass = cuts / (cuts + pulse.halfLoad);
    const hits = Math.max(3, 2 + Math.round(pulse.rimHits * mass));
    this.fall = { start: time, jellies: this.flying.size, hits, mass };
    for (let i = 0; i < hits - 1; i++) {
      const u = i / (hits - 2);
      const at = pulse.rimStart + (pulse.rimEnd - pulse.rimStart) * u;
      this.rim(time + at, mass, i, hits);
    }
  }

  private rim(time: number, mass: number, i: number, hits: number) {
    const u = i / (hits - 1);
    const side = (i % 2 ? -1 : 1) * (0.74 - 0.53 * u);
    const speed = 1.42 - 0.43 * u - 0.36 * mass;
    this.out.play("rim", time, mix.rim * (0.34 + mass) * (1 - 0.28 * u), speed, side, 3);
  }

  private finishFall(time: number) {
    const fall = this.fall;
    if (!fall) return;
    const { start, jellies, hits, mass } = fall;
    // A jelly reports lost once its last piece leaves. A few strays can linger off the rim.
    const left = jellies ? this.flying.size / jellies : 0;
    if (fall.last === undefined) {
      const [early, late] = pulse.lastRim;
      if (left > 0.5 && time + pulse.ahead < start + late) return;
      fall.last = left > 0.5 ? start + late : clamp(time, start + early, start + late);
      this.rim(fall.last, mass, hits - 1, hits);
    }
    const deadline = start + pulse.settleBy;
    const waiting = left > pulse.stragglers;
    if (waiting && time + pulse.ahead < deadline) return;
    const at = waiting ? deadline : clamp(time, fall.last + pulse.settleGap, deadline);
    this.out.play("settle", at, mix.settle * (0.24 + mass), 1, 0, 4);
    this.fall = undefined;
  }

  private breakChain() {
    this.last = -Infinity;
    this.stroke = -1;
    this.line = this.streak = 0;
    this.noteAt = -Infinity;
    this.clean = false;
  }

  hear(events: readonly GameEvent[], time: number, stageTime = time) {
    const { out, song } = this;
    const ending = events.some(e => e.kind === "round" && e.phase === "over");
    const ouch = events.some(e => e.kind === "ouch");
    if (ouch || events.some(e => e.kind === "awake")) {
      out.cancel("step", time);
      this.stepAfter = Math.max(this.stepAfter, time + touch.flare / (ouch ? touch.stingSpeed : 1));
    }
    if (ending) {
      this.fall = undefined;
      // Clear the bed before the fatal hit so its heart keeps its position and pitch.
      out.quiet(time);
      this.whiff = undefined;
    } else if (ouch) {
      this.burrUntil = time + touch.burrLead;
      this.whiff = undefined;
      out.blade(time, 0, 0);
      out.cancel("run", time);
      out.cancel("meter", time);
      out.cancel("reply", time);
      out.cancel("water", time);
    }
    let opened = true;
    for (const e of events) {
      if (e.kind === "round") {
        if (e.phase === "ready" && events.some(other => other.kind === "round" && other.phase === "start")) continue;
        this.phase = e.phase;
        if (e.phase === "over") {
          const record = e.score > this.best;
          const at = time + pulse.break;
          this.phrase(at, record ? pulse.best : pulse.over, record ? pulse.bestStep : pulse.endStep, mix.chime);
          out.play("keys", at + 0.44, mix.keys, 0.5, 0, 3);
          out.play("keys", at + 0.47, mix.keys, pitch(-5), 0.18, 3);
        } else {
          this.reset(time);
          this.best = e.best;
          if (e.phase === "ready") this.title(time);
        }
        continue;
      }
      if (this.phase === "over") continue;
      if (ending && e.kind !== "miss" && e.kind !== "ouch" && !(ouch && e.kind === "cut" && e.hazard)) continue;
      switch (e.kind) {
        case "heat":
          song.heat = unit(e.level);
          break;
        case "tossed":
          this.flying.set(e.id, e);
          // A delayed finale toss can still arrive as the sky falls.
          if (time >= this.pickup) song.between = false;
          if (!e.hazard) out.play("toss", time, mix.toss * (song.floating ? mix.floatToss : 1), (0.96 + this.r() * 0.14) / Math.sqrt(Math.max(0.3, e.size)), pan(e.at), 1);
          break;
        case "awake":
          if (!ouch) out.play("warning", time, mix.warn, 1, pan(e.at), 5);
          break;
        case "step":
          if (time >= this.stepAfter) out.play("step", time, mix.step, 1, pan(e.at), 2, "step");
          break;
        case "lost":
          this.flying.delete(e.id);
          if (!this.flying.size && !song.floating && !events.some(other => other.kind === "tossed")) {
            this.caught = 0;
            song.wait(time);
          }
          if (e.hazard && !e.wasCut) out.play("toss", time, mix.miss, 0.69, 0, 1);
          break;
        case "cut":
          // The arena follows every cut, including a sealed one, with its splash.
          opened = !e.hazard && e.spills;
          this.cut(e, time, ouch);
          break;
        case "burst":
          this.whiff = undefined;
          this.hitCrumb = true;
          if (time >= this.burrUntil && time - this.popped >= touch.burstGap) {
            this.popped = time;
            out.play("plain", time, mix.burst, touch.burstSpeed + this.r() * touch.spread, pan(e.at), 1);
          }
          break;
        case "touch":
          if (time >= this.burrUntil && e.speed <= touch.slow && time - this.contact >= touch.contactGap && !this.flying.get(e.id)?.hazard &&
              !events.some(other => (other.kind === "cut" || other.kind === "burst") && other.id === e.id)) {
            this.contact = time;
            out.play("contact", time, mix.contact, 0.81 + pace(e.speed), pan(e.at), 0);
          }
          break;
        case "blade":
          if (time < this.burrUntil) break;
          this.fast = Math.max(this.fast, pace(e.speed));
          out.blade(time, pace(e.speed), pan(e.at));
          break;
        case "stroke":
          if (e.phase === "end") {
            out.blade(time, 0, pan(e.at));
            if (time >= this.burrUntil && !this.hitCrumb && this.stroke !== e.stroke && this.fast > touch.miss) {
              this.whiff = { stroke: e.stroke, side: pan(e.at), speed: this.fast, after: time + touch.grace };
            }
          }
          this.hitCrumb = false;
          this.fast = 0;
          break;
        case "gush":
        case "splash": {
          if (time < this.burrUntil || song.between) break;
          const gush = e.kind === "gush";
          if (!gush && !opened) {
            opened = true;
            break;
          }
          if (time - (gush ? this.pour : this.splash) < (gush ? touch.gushGap : touch.splashGap) || e.strength <= 0) break;
          if (gush) this.pour = time;
          else this.splash = time;
          const speed = liquid[e.liquid ?? "plain"].pitch * (0.91 + 0.19 * this.r());
          const level = (gush ? mix.gush : mix.splash) * (song.floating ? mix.floatWater : 1);
          out.play("pour", time, level * Math.sqrt(unit(e.strength)), speed * (gush ? 1 : touch.splashSpeed), pan(e.at), 1, "water");
          break;
        }
        case "charge":
          if (e.level >= 0.78 && e.level < 1 && !this.charged) {
            this.charged = true;
            if (time >= this.burrUntil && this.line < 3) {
              this.phrase(time + pulse.meterDelay, pulse.rise, 15 / pulse.bpm, mix.chime * 0.52, 0, "meter");
            }
          }
          if (e.level === 1 || e.level < 0.4) out.cancel("meter", time);
          if (e.level < 0.4) this.charged = false;
          break;
        case "hold": {
          const count = clamp(e.count, 0, pulse.hold.length);
          if (count > this.caught && !song.floating && time >= this.burrUntil) {
            song.ray(time);
            out.play("tick", time, mix.tick, pitch(pulse.hold[count - 1]), pan(e.at), 3);
          }
          this.caught = count;
          break;
        }
        case "rush":
          this.fall = undefined;
          this.caught = 0;
          out.cancel("count", time);
          out.cancel("meter", time);
          if (e.phase === "ending") {
            const step = Math.min(pulse.countStep, e.seconds / pulse.warning.length);
            const first = time + e.seconds - step * pulse.warning.length;
            this.phrase(first, pulse.warning, step, mix.chime, 0, "count");
          } else {
            song.floating = e.phase === "start";
            out.float(time, song.floating);
            if (song.floating) {
              song.between = false;
              out.play("lift", time, mix.lift, 1, 0, 5);
            } else this.land(time, e.cuts);
          }
          break;
        case "score":
          if (time >= this.burrUntil && this.best > 0 && !this.record && e.score > this.best) {
            this.record = true;
            this.phrase(time + 0.08, pulse.record, 0.093, mix.chime * 0.67, pan(e.at));
          }
          break;
        case "heart":
          song.hearts(e.left, time);
          this.phrase(time + 0.1, pulse.heart, 0.116, mix.chime, pan(e.at));
          break;
        case "miss":
        case "ouch":
          this.breakChain();
          if (e.kind === "miss" && !this.flying.size) song.wait(time);
          song.hearts(e.left, time);
          this.hurt = time;
          out.duck(time, true);
          out.play("heart", time, mix.heart, e.kind === "ouch" ? 0.84 : 1, pan(e.at), 5);
          break;
      }
    }
    // A late cut can still belong to the stroke whose finger just lifted.
    if (this.whiff && time >= this.whiff.after) {
      out.play("toss", time, mix.miss * this.whiff.speed, 1.68, this.whiff.side, 0);
      this.whiff = undefined;
    }
    this.finishFall(time);
    if (this.phase === "start") song.advance(time, stageTime);
  }
}
