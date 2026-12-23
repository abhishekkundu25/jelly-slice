import {
  addBell, addBubble, addNoise, addThud, between, clamp, createTape, finish, pitchBetween, type Random, type Tape,
} from "./dsp";

export type Samples = Float32Array<ArrayBuffer>;

/** Small pieces speak higher and jiggle faster than a whole jelly. */
const pieceSize = (size: number) => clamp(size, 0.03, 1);
const bodyPitch = (size: number) => 80 * Math.pow(pieceSize(size), -0.26);
const jiggleRate = (size: number) => 7.5 * Math.pow(pieceSize(size), -0.22);
const vary = (random: Random, amount: number) => 1 + amount * (random() * 2 - 1);
const burst = (attack: number, decay: number, gain: number) => (t: number) =>
  gain * Math.min(1, t / attack) * Math.exp(-t / decay);

function addWetClick(tape: Tape, at: number, gain: number, low = 700, high = 1900) {
  const { random } = tape;
  const freq = pitchBetween(random, low, high);
  addBubble(tape, at, { freq, gain, rise: 0.1 });
  addBubble(tape, at + between(random, 0.003, 0.009), { freq: freq * between(random, 0.55, 0.8), gain: gain * 0.7 });
}

/** Bubbles scattered over `seconds`, thinning out towards the end when `bias` is above 1. */
function addBubbles(
  tape: Tape,
  at: number,
  seconds: number,
  count: number,
  { low, high, gain, bias = 1, ring = 1.3 }: { low: number; high: number; gain: number; bias?: number; ring?: number },
) {
  const { random } = tape;
  for (let i = 0; i < count; i++) {
    const when = Math.pow(random(), bias);
    addBubble(tape, at + when * seconds, {
      freq: pitchBetween(random, low, high),
      gain: gain * between(random, 0.25, 1) * (1 - 0.6 * when),
      ring: ring * vary(random, 0.3),
      rise: between(random, 0.08, 0.3),
    });
  }
}

/**
 * The sway a jelly keeps after it was disturbed. Both layers are noise, not tones: a steady pitch
 * with vibrato turns into a cartoon boing.
 */
function addJiggle(tape: Tape, at: number, size: number, gain: number) {
  const { random } = tape;
  const rate = jiggleRate(size) * vary(random, 0.12);
  const decay = 0.09 + 0.1 * pieceSize(size);
  const freq = bodyPitch(size) * vary(random, 0.08);
  const sway = (t: number) => Math.sin(2 * Math.PI * rate * t * (1 - 0.12 * t));
  const deep = burst(0.03, decay, gain), bright = burst(0.02, decay * 0.8, gain * 0.55);
  addNoise(tape, at, decay * 7, {
    freq: (t) => freq * 1.25 * (1 + 0.18 * sway(t)),
    gain: (t) => deep(t) * (0.6 + 0.4 * sway(t)),
    resonance: 3,
  });
  addNoise(tape, at, decay * 7, {
    freq: (t) => freq * 4 * (1 + 0.35 * sway(t)),
    gain: (t) => bright(t) * (0.5 + 0.5 * sway(t)),
    resonance: 1.4,
  });
}

export function impactSound(rate: number, random: Random, hardness: number, size: number): Samples {
  const piece = pieceSize(size);
  const tape = createTape(rate, 0.4 + 0.5 * piece, random);
  const freq = bodyPitch(size) * vary(random, 0.07);
  addThud(tape, 0, {
    freq, gain: 1, attack: 0.007 - 0.004 * hardness, decay: 0.035 + 0.045 * piece,
    drop: 0.35 + 0.5 * hardness, swayRate: jiggleRate(size), sway: 0.04,
  });
  const slap = (320 + 900 * hardness) * vary(random, 0.12);
  addNoise(tape, 0, 0.25, {
    freq: (t) => slap * (0.5 + 0.5 * Math.exp(-t / 0.03)),
    gain: burst(0.004, 0.012 + 0.018 * piece, 0.3 + 0.35 * hardness),
    resonance: 0.8,
  });
  addJiggle(tape, 0.035, size, 0.22 + 0.2 * hardness);
  addWetClick(tape, between(random, 0.004, 0.014), 0.1 + 0.14 * hardness, 500, 1300);
  addBubbles(tape, 0.02, 0.12 + 0.2 * piece, Math.round(3 + 9 * hardness * vary(random, 0.4)), {
    low: 260 / Math.pow(piece, 0.15), high: 1000 / Math.pow(piece, 0.1), gain: 0.16 + 0.12 * hardness, bias: 1.6,
  });
  return finish(tape, 1);
}

export function pokeSound(rate: number, random: Random, strength: number): Samples {
  const tape = createTape(rate, 0.42, random);
  const freq = between(random, 125, 165);
  addThud(tape, 0, { freq, gain: 0.6, attack: 0.008, decay: 0.035, drop: 0.3, swayRate: 12, sway: 0.05 });
  addNoise(tape, 0, 0.12, {
    freq: (t) => (380 + 500 * strength) * (0.6 + 0.4 * Math.exp(-t / 0.02)),
    gain: burst(0.006, 0.018, 0.32), resonance: 1.1,
  });
  addBubble(tape, between(random, 0.012, 0.03), {
    freq: between(random, 260, 380), gain: 0.35, ring: 1.1, rise: 0.2,
  });
  addWetClick(tape, between(random, 0.035, 0.07), 0.16);
  addBubbles(tape, 0.03, 0.1, 2 + Math.round(4 * strength), { low: 350, high: 1200, gain: 0.16 });
  addJiggle(tape, 0.04, 0.4, 0.12 + 0.14 * strength);
  return finish(tape, 1);
}

export function releaseSound(rate: number, random: Random, stretch: number): Samples {
  const tape = createTape(rate, 0.6, random);
  const letGo = 0.035 + 0.03 * stretch;
  addBubbles(tape, 0, letGo, 4 + Math.round(6 * stretch), { low: 450, high: 1500, gain: 0.2 });
  addNoise(tape, 0, letGo + 0.06, {
    freq: (t) => 350 + (700 * t) / letGo,
    gain: (t) => (t < letGo ? 0.26 * Math.pow(t / letGo, 2) : 0.26 * Math.exp(-(t - letGo) / 0.01)),
    resonance: 2,
  });
  addBubble(tape, letGo, { freq: between(random, 230, 310), gain: 0.8, ring: 1.05, rise: 0.22 });
  addWetClick(tape, letGo + 0.002, 0.3);
  addThud(tape, letGo, {
    freq: between(random, 105, 130), gain: 0.5, attack: 0.006, decay: 0.05, drop: 0.5, swayRate: 11, sway: 0.08,
  });
  addJiggle(tape, letGo + 0.03, 0.55, 0.18 + 0.2 * stretch);
  return finish(tape, 1);
}

export function tearSound(rate: number, random: Random, size: number): Samples {
  const seconds = 0.2 + 0.22 * clamp(size, 0, 1);
  const tape = createTape(rate, seconds + 0.45, random);
  const pull = between(random, 26, 38);
  addNoise(tape, 0, seconds + 0.05, {
    freq: (t) => 320 + (520 * t) / seconds,
    gain: (t) => {
      const swell = t < seconds ? 0.25 + 0.75 * (t / seconds) : Math.exp(-(t - seconds) / 0.012);
      // The gel holds, slips and holds again as the split runs through it.
      const slip = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * pull * t * (1 + t)), 3);
      return 0.17 * Math.min(1, t / 0.02) * swell * (0.25 + 0.75 * slip);
    },
    resonance: 1.8,
  });
  for (let t = 0.01; t < seconds; t += between(random, 0.004, 0.022)) {
    const late = t / seconds;
    addBubble(tape, t, {
      freq: pitchBetween(random, 280, 900 + 700 * late), gain: between(random, 0.12, 0.45) * (0.5 + 0.5 * late), ring: 1.2,
    });
  }
  addBubble(tape, seconds, { freq: between(random, 200, 270), gain: 0.6, ring: 1.05, rise: 0.2 });
  addWetClick(tape, seconds + 0.004, 0.3);
  addJiggle(tape, seconds + 0.02, size, 0.3);
  return finish(tape, 1);
}

export function partSound(rate: number, random: Random, size: number): Samples {
  const tape = createTape(rate, 0.6, random);
  const seconds = 0.12 + 0.08 * clamp(size, 0, 1);
  for (let t = 0; t < seconds; t += between(random, 0.007, 0.024)) {
    addBubble(tape, t, {
      freq: pitchBetween(random, 420, 1300), gain: between(random, 0.1, 0.32) * (1 - (0.5 * t) / seconds), ring: 1.1,
    });
  }
  addNoise(tape, 0, seconds + 0.1, {
    freq: (t) => 420 + (450 * t) / seconds, gain: burst(0.03, seconds * 0.5, 0.22), resonance: 1.5,
  });
  addThud(tape, seconds * 0.7, {
    freq: bodyPitch(size) * 1.15, gain: 0.55, attack: 0.012, decay: 0.05, drop: 0.2, swayRate: jiggleRate(size), sway: 0.08,
  });
  addJiggle(tape, seconds, size, 0.2);
  return finish(tape, 1);
}

export function smashSound(rate: number, random: Random, strength: number): Samples {
  const tape = createTape(rate, 1.2, random);
  addThud(tape, 0, {
    freq: between(random, 62, 74), gain: 1, attack: 0.004, decay: 0.09, drop: 1.1, swayRate: 8, sway: 0.05,
  });
  addNoise(tape, 0, 0.5, {
    freq: (t) => 380 + (700 + 700 * strength) * Math.exp(-t / 0.05), gain: burst(0.003, 0.04, 0.8), resonance: 0.7,
  });
  addNoise(tape, 0.03, 0.7, {
    freq: (t) => 700 - 420 * Math.min(1, t / 0.4),
    gain: (t) => burst(0.02, 0.15, 0.4)(t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 23 * t * (1 - 0.4 * t))),
    resonance: 2,
  });
  addBubbles(tape, 0.01, 0.25, 14 + Math.round(12 * strength), { low: 220, high: 1300, gain: 0.6, bias: 1.2 });
  addBubbles(tape, 0.15, 0.7, 8 + Math.round(12 * strength), { low: 380, high: 1500, gain: 0.34, bias: 1.4 });
  addJiggle(tape, 0.06, 1, 0.4);
  return finish(tape, 1);
}

/** Slow drift that repeats exactly once per loop, so the seam is silent. */
function drift(random: Random, seconds: number, cycles: readonly number[]) {
  const phases = cycles.map(() => random() * 2 * Math.PI);
  return (t: number) =>
    cycles.reduce((sum, c, i) => sum + Math.sin((2 * Math.PI * c * t) / seconds + phases[i]!), 0) / cycles.length;
}

export function squishLoop(rate: number, random: Random): Samples {
  const seconds = 4.7;
  const tape = createTape(rate, seconds, random, true);
  const fold = drift(random, seconds, [5, 8, 13]);
  const flutter = drift(random, seconds, [61, 89, 127]);
  addNoise(tape, 0, seconds, {
    freq: (t) => 420 * Math.pow(1.9, fold(t)),
    gain: (t) => 0.075 * (0.35 + 0.65 * Math.max(0, flutter(t) + 0.3 * fold(t))),
    resonance: 2.2,
  });
  for (let t = 0; t < seconds; t += between(random, 0.003, 0.03) * (1.4 - fold(t))) {
    const centre = 430 * Math.pow(1.8, fold(t));
    addBubble(tape, t, {
      freq: centre * between(random, 0.6, 1.9), gain: 0.4 * Math.pow(random(), 2) + 0.05, ring: 1.4,
      rise: between(random, 0.1, 0.35),
    });
  }
  return finish(tape, 1);
}

export function sliceLoop(rate: number, random: Random): Samples {
  const seconds = 3.9;
  const tape = createTape(rate, seconds, random, true);
  const glide = drift(random, seconds, [3, 7, 11]);
  const silk = drift(random, seconds, [97, 143, 211]);
  addNoise(tape, 0, seconds, {
    freq: (t) => 850 * Math.pow(1.25, glide(t)),
    gain: (t) => 0.16 * (1 + 0.3 * silk(t) + 0.25 * glide(t)),
    resonance: 0.8,
  });
  for (let t = 0; t < seconds; t += between(random, 0.01, 0.09)) {
    addBubble(tape, t, { freq: pitchBetween(random, 450, 1500), gain: 0.08 + 0.75 * Math.pow(random(), 2), ring: 1.2 });
  }
  return finish(tape, 1);
}

export function wobbleLoop(rate: number, random: Random): Samples {
  const seconds = 5;
  const tape = createTape(rate, seconds, random, true);
  const sway = drift(random, seconds, [37, 41]);
  const swell = drift(random, seconds, [2, 3]);
  const level = (t: number) => (0.5 + 0.5 * sway(t)) * (0.8 + 0.2 * swell(t));
  addNoise(tape, 0, seconds, { freq: (t) => 95 + 22 * sway(t), gain: level, resonance: 3 });
  addNoise(tape, 0, seconds, { freq: (t) => 260 + 70 * sway(t), gain: (t) => 0.45 * level(t), resonance: 2 });
  return finish(tape, 1);
}

/** Time runs on again: a deep boom that opens the room, and glass ringing above it. */
export function resumeSound(rate: number, random: Random): Samples {
  const tape = createTape(rate, 2.4, random);
  addThud(tape, 0, { freq: 46, gain: 1, attack: 0.008, decay: 0.3, drop: 1.6, dropTime: 0.05, swayRate: 5, sway: 0.03 });
  addNoise(tape, 0, 1.2, {
    freq: (t) => 130 + 520 * Math.exp(-t / 0.09), gain: burst(0.006, 0.16, 0.5), resonance: 0.8,
  });
  const root = 392 * vary(random, 0.01);
  for (const [ratio, gain, decay] of [[1, 0.16, 0.5], [1.5, 0.12, 0.42], [2.01, 0.09, 0.34], [2.76, 0.045, 0.22], [4.02, 0.016, 0.12]] as const) {
    const freq = root * ratio;
    addBell(tape, 0.015, { freq, gain, attack: 0.02, decay });
    addBell(tape, 0.03, { freq: freq * 1.004, gain: gain * 0.7, attack: 0.03, decay: decay * 0.9 });
  }
  return finish(tape, 1);
}

/** Sucked in, stretched and swallowed. */
export function gulpSound(rate: number, random: Random, size: number): Samples {
  const piece = pieceSize(size);
  const seconds = 0.13 + 0.17 * piece;
  const tape = createTape(rate, seconds + 0.6, random);
  const freq = bodyPitch(size) * vary(random, 0.08);
  addNoise(tape, 0, seconds + 0.06, {
    freq: (t) => freq * (2.2 + 6 * Math.pow(Math.max(0, 1 - t / seconds), 1.5)),
    gain: (t) => (t < seconds ? 0.5 * Math.pow(t / seconds, 1.5) : 0.5 * Math.exp(-(t - seconds) / 0.012)),
    resonance: 2.6,
  });
  for (let t = 0; t < seconds; t += between(random, 0.008, 0.03)) {
    const sunk = t / seconds;
    addBubble(tape, t, {
      freq: freq * between(random, 4, 9) * (1 - 0.55 * sunk), gain: between(random, 0.1, 0.35), ring: 1.3, rise: -0.05,
    });
  }
  addThud(tape, seconds * 0.55, {
    freq: freq * 0.72, gain: 0.95, attack: 0.03, decay: 0.06 + 0.06 * piece, drop: 1.7, dropTime: 0.05 + 0.05 * piece,
    swayRate: 9, sway: 0.03,
  });
  addBubble(tape, seconds + 0.05, { freq: freq * 2.1, gain: 0.45, ring: 1.1, rise: 0.05 });
  addWetClick(tape, seconds + 0.055, 0.14, 500, 1100);
  return finish(tape, 1);
}

export function plopSound(rate: number, random: Random): Samples {
  const tape = createTape(rate, 0.2, random);
  const freq = pitchBetween(random, 330, 640);
  addBubble(tape, 0, { freq, gain: 1, ring: between(random, 1.3, 1.9), rise: between(random, 0.2, 0.42) });
  if (random() < 0.45) {
    addBubble(tape, between(random, 0.03, 0.06), { freq: freq * between(random, 1.25, 1.6), gain: 0.4, ring: 1.3, rise: 0.3 });
  }
  addWetClick(tape, 0.002, between(random, 0.08, 0.2));
  addThud(tape, 0, {
    freq: between(random, 170, 220), gain: 0.35, attack: 0.004, decay: 0.018, drop: 0.3, swayRate: 12, sway: 0,
  });
  return finish(tape, 1);
}

/** The liquid of a filled jelly bursts out, splashes on the stone and trickles away. */
export function gushSound(rate: number, random: Random): Samples {
  const seconds = 0.75;
  const tape = createTape(rate, seconds + 0.3, random);
  addNoise(tape, 0, 0.4, {
    freq: (t) => 420 + 900 * Math.exp(-t / 0.09),
    gain: burst(0.012, 0.085, 0.5),
    resonance: 1.1,
  });
  addNoise(tape, 0.05, 0.6, {
    freq: (t) => 1500 - 900 * t,
    gain: (t) => 0.16 * Math.min(1, t / 0.05) * Math.exp(-t / 0.17),
    resonance: 0.9,
  });
  addBubbles(tape, 0.01, 0.35, 26, { low: 260, high: 950, gain: 0.5, bias: 1.5, ring: 1.5 });
  addBubbles(tape, 0.16, seconds - 0.16, 22, { low: 600, high: 1700, gain: 0.26, bias: 1.3 });
  addThud(tape, 0, { freq: 120, gain: 0.5, attack: 0.008, decay: 0.05, drop: 0.7, swayRate: 8, sway: 0 });
  return finish(tape, 1);
}

/** Weight leaves with a rising breath and returns with a falling one that settles. */
export function gravitySound(rate: number, random: Random, floating: boolean): Samples {
  const seconds = 1;
  const tape = createTape(rate, seconds + 0.35, random);
  const height = (t: number) => (floating ? t / seconds : 1 - t / seconds);
  addNoise(tape, 0, seconds, {
    freq: (t) => 170 * Math.pow(4.5, height(t)),
    gain: (t) => 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, t / seconds)), 1.5) * (floating ? 1 : 0.5 + t / seconds),
    resonance: 1.8,
  });
  for (const [ratio, gain] of [[1, 0.1], [1.5, 0.06]] as const) {
    addThud(tape, 0, {
      freq: (floating ? 260 : 98) * ratio, gain, attack: 0.35, decay: 0.24, drop: floating ? -0.6 : 1.6, dropTime: 0.4, swayRate: 6, sway: 0.01,
    });
  }
  if (!floating) {
    addThud(tape, seconds * 0.86, { freq: 66, gain: 0.75, attack: 0.025, decay: 0.06, drop: 0.5, swayRate: 8, sway: 0.03 });
  }
  return finish(tape, 1);
}

/** A clock tick played backwards: it swells and is cut off. */
export function tickSound(rate: number, random: Random): Samples {
  const tape = createTape(rate, 0.09, random);
  for (const [freq, gain, ring] of [[520, 0.8, 1.6], [980, 0.6, 2.6], [1630, 0.3, 4]] as const) {
    addBubble(tape, 0.004, { freq: freq * vary(random, 0.02), gain, ring, rise: 0 });
  }
  return finish(tape, 1).reverse();
}

/** Glass struck over and over, each stroke left to ring. Played backwards it breathes in. */
export function shimmerLoop(rate: number, random: Random): Samples {
  const seconds = 4.4;
  const tape = createTape(rate, seconds, random, true);
  const chord = [1, 1.5, 2, 2.25, 3, 4];
  for (let stroke = 0; stroke < 8; stroke++) {
    const at = (stroke * seconds) / 8;
    for (const ratio of chord) {
      if (random() < 0.35) continue;
      addBell(tape, at + between(random, 0, 0.05), {
        freq: 261.6 * ratio * vary(random, 0.004), gain: between(random, 0.4, 1) / ratio, attack: 0.012, decay: between(random, 0.16, 0.3),
      });
    }
  }
  const breath = (t: number) => Math.pow(0.5 + 0.5 * Math.cos((2 * Math.PI * 4 * t) / seconds), 2);
  addNoise(tape, 0, seconds, { freq: (t) => 420 + 420 * breath(t), gain: (t) => 0.1 + 0.32 * breath(t), resonance: 1.6 });
  return finish(tape, 1);
}

export function rumbleLoop(rate: number, random: Random): Samples {
  const seconds = 5.3;
  const tape = createTape(rate, seconds, random, true);
  const heave = drift(random, seconds, [2, 3, 5]);
  addNoise(tape, 0, seconds, { freq: (t) => 46 + 9 * heave(t), gain: (t) => 0.8 + 0.3 * heave(t), resonance: 2.6 });
  // Small speakers cannot play the rumble itself, so a little of its overtones goes along.
  addNoise(tape, 0, seconds, { freq: (t) => 125 + 30 * heave(t), gain: (t) => 0.22 + 0.12 * heave(t), resonance: 2 });
  return finish(tape, 1);
}

/** A growl that falls for ever: voices an octave apart sink together, fading in at the top and out at the bottom. */
export function growlLoop(rate: number, random: Random): Samples {
  const seconds = 2.6;
  const tape = createTape(rate, seconds, random, true);
  const { samples } = tape;
  const lowest = 42;
  // Whole cycles per voice, so each one arrives where the voice below it starts.
  const cycles = Math.round((lowest * seconds) / (2 * Math.LN2));
  for (let voice = 0; voice < 5; voice++) {
    for (let i = 0; i < samples.length; i++) {
      const p = i / samples.length;
      const phase = 2 * Math.PI * cycles * 2 ** voice * 2 * (1 - 2 ** -p);
      const height = (voice + 1 - p) / 5;
      const rattle = 0.8 + 0.2 * Math.sin(2 * Math.PI * 60 * p);
      samples[i]! += Math.pow(Math.sin(Math.PI * height), 2) * rattle * Math.tanh(1.3 * Math.sin(phase));
    }
  }
  addNoise(tape, 0, seconds, {
    freq: () => 260, gain: (t) => 0.2 + 0.15 * Math.sin((2 * Math.PI * 60 * t) / seconds), resonance: 1.2,
  });
  return finish(tape, 1);
}

/** An old kitchen motor: hum, brushes and a gear train with one tooth that is worn. */
export function motorLoop(rate: number, random: Random): Samples {
  const seconds = 2;
  const tape = createTape(rate, seconds, random, true);
  const { samples } = tape;
  const turns = 11;
  const teeth = 7;
  for (let i = 0; i < samples.length; i++) {
    const p = i / samples.length;
    const uneven = 1 + 0.12 * Math.sin(2 * Math.PI * turns * p);
    let hum = 0;
    for (const [cycles, gain] of [[118, 0.55], [236, 0.4], [354, 0.16], [472, 0.12], [708, 0.05]] as const) {
      hum += gain * Math.sin(2 * Math.PI * cycles * p + 0.3 * Math.sin(2 * Math.PI * turns * p));
    }
    samples[i] = 0.55 * uneven * hum;
  }
  addNoise(tape, 0, seconds, { freq: () => 950, gain: () => 0.07, resonance: 1 });
  for (let tooth = 0; tooth < turns * teeth; tooth++) {
    const worn = tooth % teeth === 0;
    addBubble(tape, (tooth * seconds) / (turns * teeth) + between(random, 0, 0.0015), {
      freq: (worn ? 430 : 720) * vary(random, 0.06), gain: worn ? 0.55 : between(random, 0.16, 0.26), ring: 1.6, rise: 0,
    });
  }
  return finish(tape, 1);
}
