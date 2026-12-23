export type Random = () => number;

/** Mono sound being built. A looping tape wraps, so whatever runs past the end lands at the start. */
export interface Tape {
  readonly samples: Float32Array<ArrayBuffer>;
  readonly rate: number;
  readonly loop: boolean;
  readonly random: Random;
}

export function createTape(rate: number, seconds: number, random: Random, loop = false): Tape {
  return { samples: new Float32Array(Math.ceil(rate * seconds)), rate, loop, random };
}

export const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export const between = (random: Random, low: number, high: number) => low + (high - low) * random();

/** Pitch is heard in ratios, so frequencies are drawn evenly on a log scale. */
export const pitchBetween = (random: Random, low: number, high: number) =>
  low * Math.pow(high / low, random());

function mix(tape: Tape, index: number, value: number) {
  const { samples, loop } = tape;
  if (loop) samples[index % samples.length]! += value;
  else if (index < samples.length) samples[index]! += value;
}

/**
 * A gas bubble popping in liquid: a damped sine whose pitch rises as the bubble nears the surface.
 * The damping law is van den Doel's fit for water; `ring` above 1 makes it linger.
 */
export function addBubble(
  tape: Tape,
  at: number,
  { freq, gain, ring = 1, rise = 0.15 }: { freq: number; gain: number; ring?: number; rise?: number },
) {
  const { rate } = tape;
  const damping = (0.13 * freq + 0.0072 * Math.pow(freq, 1.5)) / ring;
  const start = Math.floor(at * rate);
  const length = Math.ceil((7 / damping) * rate);
  const attack = Math.max(1, rate * Math.min(0.0025, 0.35 / freq));
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * freq * (1 + rise * damping * t)) / rate;
    const onset = i < attack ? 0.5 - 0.5 * Math.cos((Math.PI * i) / attack) : 1;
    mix(tape, start + i, gain * onset * Math.exp(-damping * t) * Math.sin(phase));
  }
}

/** A glassy partial: a pure tone that rings out. */
export function addBell(
  tape: Tape,
  at: number,
  { freq, gain, attack, decay }: { freq: number; gain: number; attack: number; decay: number },
) {
  const { rate } = tape;
  const start = Math.floor(at * rate);
  const length = Math.ceil((attack + decay * 6) * rate);
  const fall = Math.exp(-1 / (decay * rate));
  let level = gain;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const onset = t < attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / attack) : 1;
    mix(tape, start + i, level * onset * Math.sin(2 * Math.PI * freq * t));
    level *= fall;
  }
}

/** The body of a soft mass: a low tone that starts sharp, sinks, then sways in pitch and level. */
export function addThud(
  tape: Tape,
  at: number,
  thud: {
    freq: number;
    gain: number;
    attack: number;
    decay: number;
    /** How far above `freq` it starts, and the seconds it takes to sink. */
    drop: number;
    dropTime?: number;
    swayRate: number;
    sway: number;
  },
) {
  const { rate, samples } = tape;
  const { dropTime = 0.022 } = thud;
  const start = Math.floor(at * rate);
  const length = Math.min(samples.length - start, Math.ceil(thud.decay * 7 * rate));
  let phase = 0;
  for (let i = 0; i < length; i++) {
    const t = i / rate;
    const swing = Math.sin(2 * Math.PI * thud.swayRate * t);
    phase += (2 * Math.PI * thud.freq * (1 + thud.drop * Math.exp(-t / dropTime) + thud.sway * swing)) / rate;
    const onset = t < thud.attack ? 0.5 - 0.5 * Math.cos((Math.PI * t) / thud.attack) : 1;
    const level = onset * Math.exp(-t / thud.decay) * (1 + 2.5 * thud.sway * swing);
    // Driving the sine adds the overtones that small speakers need to suggest the low note.
    mix(tape, start + i, thud.gain * Math.tanh(1.8 * level * Math.sin(phase)));
  }
}

/** Band-passed noise. `freq` and `gain` are functions of seconds since `at`; a gain of 1 is about 1 RMS. */
export function addNoise(
  tape: Tape,
  at: number,
  seconds: number,
  { freq, gain, resonance }: { freq: (t: number) => number; gain: (t: number) => number; resonance: number },
) {
  const { rate, samples, random, loop } = tape;
  const start = Math.floor(at * rate);
  const length = loop ? samples.length : Math.min(samples.length - start, Math.ceil(seconds * rate));
  const white = new Float32Array(Math.max(0, length));
  for (let i = 0; i < length; i++) white[i] = random() * 2 - 1;
  const damp = 1 / resonance;
  let low = 0;
  let band = 0;
  let smooth = 0;
  let g = 0;
  let unity = 0;
  // A loop runs the filter once around first, so its state matches where the end meets the start.
  for (let i = loop ? -length : 0; i < length; i++) {
    const t = i / rate;
    if (i % 32 === 0) {
      const centre = Math.min(freq(t), rate * 0.4);
      g = Math.tan((Math.PI * centre) / rate);
      unity = 2.2 * Math.sqrt((resonance * rate) / (Math.PI * centre));
    }
    const high = (white[i < 0 ? i + length : i]! - (damp + g) * band - low) / (1 + g * (g + damp));
    const bandOut = g * high + band;
    const lowOut = g * bandOut + low;
    band = g * high + bandOut;
    low = g * bandOut + lowOut;
    smooth += Math.min(1, 2 * g) * (bandOut * damp - smooth);
    if (i >= 0) mix(tape, start + i, smooth * unity * gain(t));
  }
}

/** Scales the loudest sample to `peak` and fades the last milliseconds of a one-shot to silence. */
export function finish(tape: Tape, peak: number): Float32Array<ArrayBuffer> {
  const { samples, rate, loop } = tape;
  let loudest = 1e-6;
  for (const value of samples) loudest = Math.max(loudest, Math.abs(value));
  const fade = loop ? 0 : Math.floor(rate * 0.02);
  for (let i = 0; i < samples.length; i++) {
    const left = samples.length - 1 - i;
    samples[i]! *= (peak / loudest) * (left < fade ? left / fade : 1);
  }
  return samples;
}
