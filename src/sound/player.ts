import type { Bank, Patch } from "./tuning";

declare const sampleRate: number, currentFrame: number;
declare class AudioWorkletProcessor { readonly port: MessagePort }
declare function registerProcessor(name: string, processor: typeof Player): void;

export type Command = { id: number; stop: number } | Start;
export interface Start {
  id: number; at: number; pos: number; name: Patch; index: number; speed: number; gain: number; pan: number; bus: number;
}

interface Voice {
  id: number;
  clip: Float32Array;
  bus: number;
  at: number;
  end: number;
  pos: number;
  step: number;
  left: number;
  right: number;
}

// Only the tiny sampler runs on the render thread. The bank is already made.
class Player extends AudioWorkletProcessor {
  private readonly voices: Voice[] = [];
  private readonly fade = Math.round(sampleRate * 0.006);

  constructor({ processorOptions }: { processorOptions: { bank: Bank; rate: number } }) {
    super();
    const { bank, rate } = processorOptions;
    this.port.onmessage = ({ data }: MessageEvent<Command[]>) => {
      if (!data.length) this.port.postMessage(null);
      for (const c of data) {
        if ("stop" in c) {
          const voice = this.voices.find(v => v.id === c.id);
          if (voice) {
            const stop = Math.round(c.stop * sampleRate);
            voice.end = stop <= voice.at ? stop : stop + this.fade;
          }
        } else {
          const angle = (c.pan + 1) * Math.PI * 0.25;
          this.voices.push({
            id: c.id, clip: bank[c.name][c.index], bus: c.bus, at: Math.round(c.at * sampleRate), end: Infinity,
            pos: c.pos, step: c.speed * rate / sampleRate, left: c.gain * Math.cos(angle), right: c.gain * Math.sin(angle),
          });
        }
      }
    };
  }

  process(_: Float32Array[][], outputs: Float32Array[][]) {
    const frames = outputs[0][0].length;
    for (let index = this.voices.length - 1; index >= 0; index--) {
      const v = this.voices[index];
      if (v.end <= v.at) {
        this.voices[index] = this.voices[this.voices.length - 1];
        this.voices.pop();
        continue;
      }
      if (v.at >= currentFrame + frames) continue;
      const l = outputs[v.bus][0], r = outputs[v.bus][1];
      const a = v.clip;
      for (let i = Math.max(v.at - currentFrame, 0); i < frames; i++) {
        const j = Math.floor(v.pos);
        const left = v.end - (currentFrame + i);
        if (j + 2 >= a.length || left <= 0) {
          this.voices[index] = this.voices[this.voices.length - 1];
          this.voices.pop();
          break;
        }
        const f = v.pos - j;
        const b = a[j], c = a[j + 1];
        const m = 0.5 * (c - a[Math.max(0, j - 1)]);
        const n = 0.5 * (a[j + 2] - b);
        const y = b + f * (m + f * (3 * (c - b) - 2 * m - n + f * (m + n - 2 * (c - b))));
        const value = left < this.fade ? y * left / this.fade : y;
        l[i] += value * v.left;
        r[i] += value * v.right;
        v.pos += v.step;
      }
    }
    return true;
  }
}

registerProcessor("jelly-player", Player);
