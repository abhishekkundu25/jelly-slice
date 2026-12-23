import { clamp, type Random } from "../audio/dsp";
import type { GameEvent, Spot } from "../game/contract";
import { unit, type Output } from "./mix";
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
  private last = -Infinity;
  private stroke = -1;
  private fast = 0;
  private charged = false;
  private pour = -Infinity;
  private splash = -Infinity;
  private hurt = -Infinity;
  private contact = -Infinity;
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

  private phrase(time: number, notes: number[], spacing: number, gain: number, side = 0) {
    for (let i = 0; i < notes.length; i++) {
      const end = i === notes.length - 1;
      this.out.play(end ? "ring" : "note", time + i * spacing, gain * (end ? 1 : 0.86),
        pitch(notes[i]), side + 0.09 * (i % 2 ? -1 : 1), 4);
    }
  }

  private reset(time: number) {
    this.out.quiet(time);
    this.flying.clear();
    this.contact = this.reply = -Infinity;
    this.last = this.pour = this.splash = this.hurt = this.lastSnap = -Infinity;
    this.stroke = -1;
    this.fast = this.crowd = this.streak = 0;
    this.charged = this.clean = this.record = false;
    this.whiff = undefined;
    this.song.begin(time);
  }

  private cut(e: Cut, time: number) {
    if (this.whiff?.stroke === e.stroke) this.whiff = undefined;
    const side = pan(e.nick);
    if (e.hazard) {
      this.breakChain();
      this.out.play("warning", time, mix.warn, 0.68, side, 5);
      return;
    }
    const kind = e.spills && e.liquid ? e.liquid : "plain";
    const centered = Math.min(...e.parts) >= e.whole * touch.clean;
    const cleanRun = e.depth === 1 && this.clean && centered;
    const run = this.song.floating || cleanRun || e.stroke === this.stroke || e.time - this.last <= pulse.chain;
    this.streak = run && this.last !== -Infinity ? this.streak + 1 : 0;
    if (e.depth === 1) this.clean = centered;
    this.stroke = e.stroke;
    this.last = e.time;
    if (!this.streak) this.first = liquid[kind].start;
    const speed = pace(e.speed);
    const size = clamp((this.flying.get(e.id)?.size ?? 1) * Math.cbrt(e.whole), touch.minSize, touch.maxSize);
    const center = unit(2 * Math.min(...e.parts) / Math.max(0.001, e.whole));
    const grazed = 1 - unit(center / (2 * touch.graze));
    const high = Math.tanh(e.nick.y / 2);
    const small = size ** touch.sizePitch * (1 + touch.lift * grazed);
    const edge = (touch.edge + touch.speedPitch * speed + touch.heightPitch * high + touch.spread * this.r()) * small ** 0.53;
    const weight = small * (1 + (this.r() - 0.5) * touch.weightSpread) * liquid[kind].weight;
    this.crowd = 1 + this.crowd * Math.exp((this.lastSnap - time) / touch.pileup);
    this.lastSnap = time;
    const level = (1 - touch.speedGain * (1 - speed)) * (1 - touch.centerGain * (1 - center)) / Math.sqrt(this.crowd);
    const floating = this.song.floating;
    this.out.play(kind, time, level * mix.snap * (floating ? mix.floatSkin : 1), edge, side, 5);
    const body = mix.body * (1 - touch.thin * grazed) * (floating ? mix.floatWeight : Math.sqrt(size));
    this.out.play(kind === "plain" ? "dry" : "body", time + touch.bodyDelay, level * body, weight, side, 3);

    // Fade a second octave in underneath long runs so that they can keep climbing.
    const degree = this.first + this.streak;
    const step = degree < 7 ? degree : 7 + (degree - 7) % 5;
    const n = pulse.scale[(step + 3) % 5] + 12 * (Math.floor((step + 3) / 5) - 1);
    const blend = Math.max(0, n - 12) * Math.PI / 24;
    const at = this.song.align(time);
    const depth = 1 - touch.depthGain * (1 - unit(e.depth / touch.depth));
    const gain = (floating ? mix.ring : mix.note) * depth * (1 - touch.thin * grazed) / this.crowd ** 0.32;
    const voice = floating ? "ring" : "note";
    this.out.play(voice, at, gain * Math.cos(blend), pitch(n), side, 4);
    if (blend) this.out.play(voice, at, gain * Math.sin(blend), pitch(n - 12), side, 4);
    if (e.depth === 1 && centered && at + pulse.replyDelay - this.reply >= pulse.replyGap) {
      this.reply = at + pulse.replyDelay;
      const octave = pitch(blend > Math.PI / 4 ? n : n + 12);
      this.out.play("note", this.reply, mix.reply / Math.sqrt(this.crowd), octave, side, 3, "reply");
    }
    if (time - this.hurt > 0.27) this.out.duck(time, false);
  }

  private breakChain() {
    this.last = -Infinity;
    this.stroke = -1;
    this.streak = 0;
    this.clean = false;
  }

  hear(events: readonly GameEvent[], time: number) {
    const { out, song } = this;
    let opened = true;
    for (const e of events) {
      if (e.kind === "round") {
        if (e.phase === "ready" && events.some(other => other.kind === "round" && other.phase === "start")) continue;
        this.phase = e.phase;
        if (e.phase === "over") {
          this.whiff = undefined;
          const record = e.score > this.best;
          out.quiet(time);
          if (time === this.hurt) out.play("heart", time, mix.heart, 0.94, 0, 5);
          this.phrase(time + 0.18, record ? pulse.best : pulse.over, record ? 0.112 : 0.148, mix.chime);
          out.play("keys", time + 0.62, mix.keys, 0.5, 0, 3);
          out.play("keys", time + 0.65, mix.keys, pitch(-5), 0.18, 3);
        } else {
          this.reset(time);
          this.best = e.best;
          if (e.phase === "ready") this.title(time);
        }
        continue;
      }
      if (this.phase === "over") continue;
      switch (e.kind) {
        case "heat":
          song.heat = unit(e.level);
          break;
        case "tossed":
          this.flying.set(e.id, e);
          if (e.hazard) out.play("warning", time, mix.warn, 1, pan(e.at), 5);
          else out.play("toss", time, mix.toss * (song.floating ? mix.floatToss : 1), (0.96 + this.r() * 0.14) / Math.sqrt(Math.max(0.3, e.size)), pan(e.at), 1);
          break;
        case "lost":
          this.flying.delete(e.id);
          if (e.hazard && !e.wasCut) out.play("toss", time, mix.miss, 0.69, 0, 1);
          break;
        case "cut":
          // The arena follows every cut, including a sealed one, with its splash.
          opened = e.spills;
          this.cut(e, time);
          break;
        case "touch":
          if (e.speed <= touch.slow && time - this.contact >= touch.contactGap && !this.flying.get(e.id)?.hazard &&
              !events.some(other => other.kind === "cut" && other.id === e.id)) {
            this.contact = time;
            out.play("contact", time, mix.contact, 0.81 + pace(e.speed), pan(e.at), 0);
          }
          break;
        case "blade":
          this.fast = Math.max(this.fast, pace(e.speed));
          out.blade(time, pace(e.speed), pan(e.at));
          break;
        case "stroke":
          if (e.phase === "end") {
            out.blade(time, 0, pan(e.at));
            if (this.stroke !== e.stroke && this.fast > touch.miss) {
              this.whiff = { stroke: e.stroke, side: pan(e.at), speed: this.fast, after: time + touch.grace };
            }
          }
          this.fast = 0;
          break;
        case "gush":
        case "splash": {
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
          out.play("pour", time, level * Math.sqrt(unit(e.strength)), speed * (gush ? 1 : touch.splashSpeed), pan(e.at), 1);
          break;
        }
        case "charge":
          if (e.level >= 0.78 && e.level < 1 && !this.charged) {
            this.charged = true;
            this.phrase(time, pulse.rise, 0.134, mix.chime * 0.52);
          }
          if (e.level < 0.4) this.charged = false;
          break;
        case "rush":
          if (e.phase === "ending") {
            this.phrase(time, pulse.warning, Math.min(0.24, e.seconds / 3), mix.chime);
          } else {
            song.floating = e.phase === "start";
            out.float(time, song.floating);
            if (song.floating) out.play("lift", time, mix.lift, 1, 0, 5);
            else out.play("fall", time, mix.fall, 1, 0, 5);
          }
          break;
        case "score":
          if (this.best > 0 && !this.record && e.score > this.best) {
            this.record = true;
            this.phrase(time + 0.08, pulse.record, 0.093, mix.chime * 0.67, pan(e.at));
          }
          break;
        case "heart":
          this.phrase(time + 0.1, pulse.heart, 0.116, mix.chime, pan(e.at));
          break;
        case "miss":
        case "ouch":
          this.breakChain();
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
    if (this.phase === "start") song.advance(time);
  }
}
