import { clamp } from "../audio/dsp";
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
  source: AudioBufferSourceNode;
  volume: GainNode;
  end: number;
  rank: number;
}

function stop(voice: Voice, time: number) {
  voice.volume.gain.setTargetAtTime(0, time, 0.003);
  voice.source.stop(time + 0.018);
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
    const tone = new BiquadFilterNode(ctx, { frequency: 3400, Q: -3 });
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

  constructor(private readonly ctx: BaseAudioContext, bank: Bank, seed: number) {
    this.variants = random(seed);
    for (const name of Object.keys(bank) as Patch[]) {
      this.clips.set(name, bank[name].map(samples => {
        const b = ctx.createBuffer(1, samples.length, rate);
        b.copyToChannel(samples, 0);
        return b;
      }));
    }
    this.music = new GainNode(ctx);
    this.effects = new GainNode(ctx);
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
    const master = new GainNode(ctx);
    this.master = master.gain;
    sum.connect(highpass).connect(limiter).connect(master).connect(ctx.destination);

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
      stop(this.voices[oldest], this.now);
      this.voices.splice(oldest, 1);
    }
    const choices = this.clips.get(name)!;
    const buffer = choices[Math.floor(this.variants() * choices.length)];
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: speed });
    const volume = new GainNode(this.ctx, { gain: pan ? level : level * Math.SQRT1_2 });
    const bus = name === "keys" || name === "lead" || name === "bass" || name === "cloud" ||
      name === "kick" || name === "hat" || name === "brush" ? this.bed : this.effects;
    source.connect(volume);
    if (pan) volume.connect(new StereoPannerNode(this.ctx, { pan })).connect(bus);
    else volume.connect(bus);
    source.start(time);
    this.voices.push({ source, volume, end: time + buffer.duration / speed, rank });
  }

  blade(time: number, speed: number, pan: number) {
    ease(this.air.playbackRate, 0.47 + speed, time, 0.025);
    ease(this.airPan, pan, time);
    ease(this.airLevel, speed * mix.breeze, time);
    this.airLevel.setTargetAtTime(0, time + 0.046, 0.034);
  }

  duck(time: number, hurt: boolean) {
    ease(this.bed.gain, hurt ? mix.hurt : mix.duck, time, 0.008);
    this.bed.gain.setTargetAtTime(1, time + (hurt ? 0.24 : 0.032), mix.release);
  }

  float(time: number, on: boolean) {
    ease(this.low, on ? mix.cutBass : mix.floor, time, on ? 0.032 : 0.004);
    ease(this.wet, on ? mix.open : mix.room, time, 0.075);
  }

  quiet(time: number) {
    for (const v of this.voices) stop(v, time);
    this.voices.length = 0;
    this.blade(time, 0, 0);
    this.float(time, false);
    ease(this.bed.gain, 1, time);
  }
}

export const unit = (n: number) => clamp(n, 0, 1);
