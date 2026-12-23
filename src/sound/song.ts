import type { Random } from "../audio/dsp";
import type { Output } from "./mix";
import { mix, pulse, themes } from "./tuning";

// Let the silent beats consume the same draws as played ones. The next phrase stays in place.
const silence = { play() {} };
const tick = 15 / pulse.bpm;
export const pitch = (n: number) => 2 ** (n / 12);
const when = (step: number) => (step + (step % 2) * pulse.swing) * tick;

export class Song {
  heat = 0;
  floating = false;
  between = false;
  private danger = Infinity;
  private hushUntil = -Infinity;
  private nextBeat = Infinity;
  private start = 0;
  private step = 0;
  private changes = pulse.changes[0];
  private phrases = themes[pulse.tune];
  private melody = this.phrases[0];
  private rest = false;
  private fill = false;

  constructor(private readonly out: Output, private readonly r: Random) {}

  begin(time: number) {
    this.hushUntil = -Infinity;
    this.start = time;
    this.step = 0;
    this.heat = 0;
    this.floating = this.between = false;
    this.danger = this.nextBeat = Infinity;
  }

  wait(time: number) {
    if (this.between) return;
    this.between = true;
    this.out.cancel("music", time);
  }

  // Only the pitch follows the grid. Never wait for the skin to break.
  align(time: number) {
    const step = Math.round((time - this.start) / tick);
    const gap = this.start + when(step) - time;
    return gap > 0 && gap <= pulse.snap ? time + gap : time;
  }

  ray(time: number) {
    if (time >= this.hushUntil) this.out.cancel("music", time);
    this.hushUntil = time + pulse.starSpace;
  }

  hearts(left: number, time: number) {
    this.danger = left === 1 ? time : Infinity;
    this.nextBeat = this.danger + pulse.heartPeriod;
  }

  advance(now: number) {
    // Double pulse with the last heart on the HUD. Recede after the first few beats.
    if (now >= this.nextBeat) {
      const age = now - this.danger;
      this.nextBeat += (Math.floor((now - this.nextBeat) / pulse.heartPeriod) + 1) * pulse.heartPeriod;
      if (!this.between && !this.floating && now >= this.hushUntil) {
        const level = mix.heartbeat * (0.48 + 0.52 * Math.exp(-age / pulse.heartFade));
        this.out.play("heartbeat", now, level, 1, 0, 0);
      }
    }
    // A stalled page should come back in time, without a burst of old notes.
    this.step = Math.max(this.step, Math.floor((now - this.start) / tick));
    while (this.start + when(this.step) < now + pulse.ahead) {
      const time = this.start + when(this.step);
      if (time >= now - 0.03) this.beat(Math.max(now, time));
      this.step++;
    }
  }

  private beat(time: number) {
    const { r, heat, floating } = this;
    const out = this.between || (!floating && time < this.hushUntil) ? silence : this.out;
    const bar = Math.floor(this.step / 16);
    const part = bar % 4;
    const i = this.step % 16;
    if (!i) {
      if (!part) {
        this.changes = pulse.changes[bar ? Math.floor(r() * pulse.changes.length) : 0];
        const bridge = heat > 0.6 ? themes.skip : themes.drift;
        this.phrases = bar >= 8 && r() < 0.33 ? bridge : themes[pulse.tune];
      }
      this.melody = this.phrases[bar < 4 || !part || r() < 0.68 ? part : (part + 2) % 4];
      this.rest = bar > 0 && (part === 2 ? r() < 0.52 : r() < 0.14);
      this.fill = r() < (part === 3 ? 0.7 : 0.18);
    }

    const chord = pulse.chords[this.changes[part]];
    const velocity = 0.92 + r() * 0.14;
    const sway = bar % 2 ? 1 : -1;
    if (floating) {
      if (i % 4 === 0) {
        const note = chord[1 + (i / 4 + bar) % 3];
        out.play("cloud", time, mix.cloud * velocity, pitch(note), (i % 8 ? 0.69 : -0.69) * sway, 1);
      }
      return;
    }

    if (i === 0 || (i === 10 && heat > pulse.layers.keys)) {
      for (let j = 1; j <= 3; j++) {
        const pan = 0.38 * (j - 2) * sway;
        const n = chord[j] - (i ? 0 : 12);
        out.play("keys", time + j * 0.009, mix.keys * velocity * (i ? 0.56 : 1), pitch(n), pan, 1);
      }
    }
    if (i === 0 || i === 6 || (heat > pulse.layers.bass && i === 10) || (this.fill && i === 14)) {
      const hop = i === 6 && r() < 0.55 ? 12 : i === 14 ? 7 : 0;
      out.play("bass", time + 0.012, mix.bass * velocity * (i ? 0.8 : 1), pitch(chord[0] + hop), 0, 2);
    }
    if (i === 0 || i === 8 || (heat > pulse.layers.kick && i === 6) || (heat > pulse.layers.fill && this.fill && i === 13)) {
      out.play("kick", time, mix.kick * (0.79 + 0.21 * heat) * (i % 4 ? 0.76 : 1), velocity, 0, 3);
    }
    if (heat > pulse.layers.brush && (i === 4 || i === 12)) {
      out.play("brush", time + 0.01, mix.brush * velocity, velocity, 0.13, 1);
    }
    if (heat > pulse.layers.hat && (i % 4 === 2 || (heat > pulse.layers.doubles && (i % 2 === 0 || (this.fill && i >= 13))))) {
      out.play("hat", time + r() * 0.006, mix.hat * velocity * (i % 4 === 2 ? 1 : 0.46), velocity, -0.33 * sway, 0);
    }
    if (!this.rest) {
      for (const [at, n] of this.melody) {
        if (at !== i || (i > 8 && r() < 0.18)) continue;
        out.play("lead", time + 0.005 * r(), mix.lead * velocity * (1 - 0.21 * heat), pitch(n), 0.19 * sway, 2);
      }
    }
    if (heat > pulse.layers.reply && i % 4 === 3 && (this.rest || this.fill || r() < 0.38)) {
      const n = chord[1 + (i + bar) % 3];
      out.play("keys", time, mix.keys * 0.63 * velocity, pitch(n + 12), -0.48 * sway, 1);
    }
  }
}
