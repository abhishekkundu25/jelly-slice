import { clamp } from "../audio/dsp";
import type { Command } from "./player";
import url from "./player.ts?worker&url";
import { random } from "./random";
import { mix, pulse, rate, type Bank, type Patch } from "./tuning";

export interface Levels {
  music: number;
  effects: number;
  muted: boolean;
}

export interface Output {
  play(name: Patch, time: number, level: number, speed: number, pan: number, rank: number): void;
  blade(time: number, speed: number, pan: number): void;
  duck(time: number, hurt: boolean): void;
  float(time: number, on: boolean): void;
  quiet(time: number): void;
}

interface Voice {
  id: number;
  node?: { source: AudioBufferSourceNode; volume: GainNode };
  end: number;
  rank: number;
}

export async function loadPlayer(ctx: BaseAudioContext) {
  if (!ctx.audioWorklet) return false;
  try {
    await ctx.audioWorklet.addModule(url);
    return true;
  } catch {
    return false;
  }
}

function ease(param: AudioParam, target: number, time: number, seconds = 0.012) {
  param.cancelScheduledValues(time);
  param.setTargetAtTime(target, time, seconds);
}

function curve() {
  const table = new Float32Array(4097);
  const width = mix.ceiling - mix.knee;
  for (let i = 0; i < table.length; i++) {
    const x = (2 * i / (table.length - 1) - 1) * 4 * mix.drive;
    const over = Math.max(0, Math.abs(x) - mix.knee);
    table[i] = Math.sign(x) * (Math.min(Math.abs(x), mix.knee) + width * Math.tanh(over / width));
  }
  return table;
}

// Two unequal paths, each returning on the other side, darker every time.
function room(ctx: BaseAudioContext, sum: GainNode) {
  const send = new GainNode(ctx, { gain: mix.room });
  const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
  const join = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  send.connect(split);
  const left = new DelayNode(ctx, { delayTime: 15 / pulse.bpm });
  const right = new DelayNode(ctx, { delayTime: 22.5 / pulse.bpm });
  split.connect(left, 0);
  split.connect(right, 1);
  for (const [channel, from, to] of [[0, left, right], [1, right, left]] as const) {
    const tone = new BiquadFilterNode(ctx, { frequency: mix.echoTone, Q: -3 });
    from.connect(tone);
    tone.connect(join, 0, channel);
    tone.connect(new GainNode(ctx, { gain: mix.feedback })).connect(to);
  }
  join.connect(sum);
  return send;
}

export class Mixer implements Output {
  private readonly clips = new Map<Patch, AudioBuffer[]>();
  private readonly variants: () => number;
  private readonly voices: Voice[] = [];
  private readonly music: GainNode;
  private readonly effects: GainNode;
  private readonly bed: GainNode;
  private readonly low: AudioParam;
  private readonly wet: AudioParam;
  private readonly master: AudioParam;
  private readonly air: AudioBufferSourceNode;
  private readonly airLevel: AudioParam;
  private readonly airPan: AudioParam;
  private now = 0;
  private next = 0;
  private submitted = 0;
  private ducked = -Infinity;
  private readonly player?: AudioWorkletNode;
  private readonly commands: Command[] = [];

  constructor(private readonly ctx: BaseAudioContext, private readonly bank: Bank, seed: number, worklet: boolean,
    levels: Levels = { music: 1, effects: 1, muted: false }) {
    this.variants = random(seed);
    for (const name of Object.keys(bank) as Patch[]) {
      if (worklet && name !== "air") continue;
      this.clips.set(name, bank[name].map(samples => {
        const b = ctx.createBuffer(1, samples.length, rate);
        b.copyToChannel(samples, 0);
        return b;
      }));
    }
    this.music = new GainNode(ctx, { gain: levels.music });
    this.effects = new GainNode(ctx, { gain: levels.effects });
    this.bed = new GainNode(ctx);
    const sum = new GainNode(ctx, { gain: 0.25 });
    const dry = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" });
    const highpass = new BiquadFilterNode(ctx, { type: "highpass", frequency: mix.floor, Q: -3 });
    this.bed.connect(this.music);
    this.music.connect(dry);
    this.effects.connect(dry);
    dry.connect(sum);
    const send = room(ctx, sum);
    dry.connect(send);
    this.wet = send.gain;
    this.low = highpass.frequency;
    const limiter = new WaveShaperNode(ctx, { curve: curve(), oversample: "2x" });
    const master = new GainNode(ctx, { gain: levels.muted ? 0 : 1 });
    this.master = master.gain;
    sum.connect(highpass).connect(limiter).connect(master).connect(ctx.destination);

    if (worklet) {
      this.player = new AudioWorkletNode(ctx, "jelly-player", {
        numberOfInputs: 0, numberOfOutputs: 2, outputChannelCount: [2, 2], processorOptions: { bank, rate },
      });
      this.player.connect(this.bed, 0);
      this.player.connect(this.effects, 1);
    }
    const air = new GainNode(ctx, { gain: 0 });
    const pan = new StereoPannerNode(ctx);
    this.air = new AudioBufferSourceNode(ctx, { buffer: this.clips.get("air")![0], loop: true });
    this.air.connect(air).connect(pan).connect(this.effects);
    this.air.start();
    this.airLevel = air.gain;
    this.airPan = pan.pan;
  }

  levels({ music, effects, muted }: Levels, time: number) {
    ease(this.music.gain, music, time);
    ease(this.effects.gain, effects, time);
    ease(this.master, muted ? 0 : 1, time, 0.005);
  }

  flush() {
    if (!this.commands.length) return;
    this.player!.port.postMessage(this.commands);
    this.submitted = this.next;
    this.commands.length = 0;
  }

  // Offline rendering may consume the entire score before the first port message arrives.
  async queued() {
    const player = this.player;
    if (player) await new Promise<void>((resolve, reject) => {
      player.onprocessorerror = reject;
      player.port.onmessage = () => resolve();
      player.port.postMessage([]);
    });
  }

  private stop(voice: Voice, time: number) {
    if (voice.node) {
      voice.node.volume.gain.setTargetAtTime(0, time, 0.003);
      voice.node.source.stop(time + 0.018);
    } else if (voice.id >= this.submitted) {
      // Stolen before the end of this frame. Keep it off the wire entirely.
      this.commands.splice(this.commands.findIndex(c => c.id === voice.id), 1);
    } else {
      this.commands.push({ id: voice.id, stop: time });
    }
  }

  frame(time: number) {
    this.now = time;
    for (let i = this.voices.length - 1; i >= 0; i--) {
      if (this.voices[i].end <= time) this.voices.splice(i, 1);
    }
  }

  play(name: Patch, time: number, level: number, speed: number, pan: number, rank: number) {
    if (this.voices.length === mix.voices) {
      let oldest = 0;
      for (let i = 1; i < this.voices.length; i++) {
        if (this.voices[i].rank < this.voices[oldest].rank) oldest = i;
      }
      if (this.voices[oldest].rank > rank) return;
      this.stop(this.voices[oldest], this.now);
      this.voices.splice(oldest, 1);
    }
    const index = Math.floor(this.variants() * this.bank[name].length);
    const end = time + this.bank[name][index].length / (speed * rate);
    const id = this.next++;
    const music = name === "keys" || name === "lead" || name === "bass" || name === "cloud" ||
      name === "kick" || name === "hat" || name === "brush";
    if (this.player) {
      this.commands.push({ id, name, index, at: time, gain: level, speed, pan, bus: music ? 0 : 1 });
      this.voices.push({ id, end, rank });
    } else {
      // Web Audio is available on local HTTP pages even when worklets are disabled.
      const buffer = this.clips.get(name)![index];
      const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: speed });
      const volume = new GainNode(this.ctx, { gain: pan ? level : level * Math.SQRT1_2 });
      const bus = music ? this.bed : this.effects;
      source.connect(volume);
      if (pan) volume.connect(new StereoPannerNode(this.ctx, { pan })).connect(bus);
      else volume.connect(bus);
      source.start(time);
      this.voices.push({ id, node: { source, volume }, end, rank });
    }
  }

  blade(time: number, speed: number, pan: number) {
    ease(this.air.playbackRate, mix.airSpeed + speed, time, mix.glide);
    ease(this.airPan, pan, time);
    ease(this.airLevel, speed * mix.breeze, time);
    this.airLevel.setTargetAtTime(0, time + mix.coast, mix.airFade);
  }

  duck(time: number, hurt: boolean) {
    if (!hurt && time === this.ducked) return;
    this.ducked = time;
    ease(this.bed.gain, hurt ? mix.hurt : mix.duck, time, mix.attack);
    this.bed.gain.setTargetAtTime(1, time + (hurt ? mix.hurtHold : mix.hold), mix.release);
  }

  float(time: number, on: boolean) {
    ease(this.low, on ? mix.cutBass : mix.floor, time, on ? 0.032 : 0.004);
    ease(this.wet, on ? mix.open : mix.room, time, 0.075);
  }

  quiet(time: number) {
    for (const v of this.voices) this.stop(v, time);
    this.voices.length = 0;
    this.blade(time, 0, 0);
    this.float(time, false);
    ease(this.bed.gain, 1, time);
  }
}

export const unit = (n: number) => clamp(n, 0, 1);
