import {
  addBell, addBubble, addNoise, addThud, between, createTape, finish, pitchBetween, type Tape,
} from "../audio/dsp";
import { random } from "./random";

export const rate = 32000;
export const mix = {
  voices: 36, drive: 1.88, knee: 0.52, ceiling: 0.83, panWidth: 2.8, panLimit: 0.84,
  room: 0.095, open: 0.39, feedback: 0.41, cutBass: 240, floor: 32,
  duck: 0.84, hurt: 0.43, release: 0.105, attack: 0.008, hold: 0.032, hurtHold: 0.24,
  echoTone: 3400, glide: 0.025, coast: 0.064, airFade: 0.034, airSpeed: 0.47,
  floatSkin: 0.49, floatWeight: 0.24, floatWater: 0.46, floatToss: 0.65,
  snap: 0.53, body: 0.34, note: 0.16, ring: 0.177, reply: 0.085, contact: 0.046,
  breeze: 0.085, miss: 0.095, toss: 0.145, warn: 0.28, crumble: 0.156, step: 0.108, underBurr: 0.1, gush: 0.19, splash: 0.135,
  burst: 0.116, tick: 0.106, heartbeat: 0.063, rim: 0.196, settle: 0.217,
  lift: 0.26, fall: 0.56, heart: 0.31, button: 0.18, chime: 0.21,
  kick: 0.27, brush: 0.115, hat: 0.075, bass: 0.19, keys: 0.115, lead: 0.15, cloud: 0.093,
};

export const themes = {
  // Pairs of sixteenth and pitch. A call, two answers and a turnaround.
  moon: [
    [[0, 7], [3, 9], [6, 14], [10, 12], [14, 7]],
    [[2, 4], [6, 7], [9, 2], [12, 0]],
    [[0, 16], [3, 14], [6, 9], [11, 7], [14, 9]],
    [[2, 2], [4, 4], [7, 7], [10, 2]],
  ],
  skip: [
    [[0, 0], [2, 7], [5, 4], [6, 7], [9, 12], [14, 9]],
    [[1, 7], [4, 4], [6, 2], [10, 4], [13, 7]],
    [[0, 9], [3, 4], [5, 7], [6, 9], [10, 16], [13, 14]],
    [[0, 12], [2, 9], [6, 7], [9, 2], [14, 7]],
  ],
  drift: [
    [[0, 16], [6, 14], [11, 7]],
    [[1, 9], [4, 12], [10, 4], [14, 2]],
    [[2, 4], [6, 9], [12, 7]],
    [[0, 2], [3, 7], [8, 14], [14, 12]],
  ],
};

export const pulse = {
  tune: "moon" as keyof typeof themes,
  bpm: 112, swing: 0.092, snap: 0.005, chain: 0.63, ahead: 0.075,
  scale: [0, 2, 4, 7, 9],
  steps: 0.038, latest: 0.16, meterDelay: 0.1, replyDelay: 0.052, replyGap: 0.18,
  rimStart: 0.105, rimEnd: 0.59, halfLoad: 14, rimHits: 8,
  lastRim: [0.66, 0.79], settleGap: 0.08, settleBy: 0.9, stragglers: 1 / 6,
  hold: [7, 9, 12, 14, 16], starSpace: 0.68,
  // The two flashes of the planet rim in Show.keepWorld.
  heartRate: 1.05, heartSecond: 0.24, heartGap: 0.44, heartFade: 6,
  countStep: 0.24, afterDrop: 1.1, break: 0.7, bestStep: 0.112, endStep: 0.148,
  layers: { brush: 0.12, bass: 0.25, keys: 0.27, hat: 0.3, kick: 0.46, reply: 0.48, doubles: 0.68, fill: 0.75 },
  rise: [7, 14], warning: [14, 9, 7], heart: [4, 7, 12], record: [9, 14, 19],
  // Bass, then three upper voices. All pitches are semitones from E flat.
  chords: [
    [0, 4, 7, 14], [-3, 4, 7, 12], [5, 5, 9, 16], [7, 5, 9, 14],
    [4, 2, 7, 14], [2, 5, 9, 12], [5, 4, 9, 12], [7, 2, 7, 12],
  ],
  changes: [[0, 1, 6, 3], [0, 4, 6, 7], [1, 4, 2, 3], [6, 5, 1, 7]],
  title: [7, 9, 14, 12], over: [7, 4, 2, 0], best: [7, 9, 14, 16, 19, 24],
};

export const touch = {
  fast: 45, miss: 0.42, grace: 0.06, clean: 0.41, minSize: 0.16, maxSize: 1.65, sizePitch: -0.36,
  burstGap: 0.044, burstSpeed: 1.41, burrLead: 0.08, flare: 0.22, stingSpeed: 0.68, graze: 0.23, thin: 0.76, lift: 0.65, slow: 13, contactGap: 0.12,
  edge: 0.83, speedPitch: 0.29, heightPitch: 0.068, spread: 0.12, weightSpread: 0.18,
  speedGain: 0.25, centerGain: 0.21, depthGain: 0.14, depth: 3, bodyDelay: 0.002,
  pileup: 0.087, noteDuck: 0.32, gushGap: 0.07, splashGap: 0.105, splashSpeed: 1.75,
};

export const liquid = {
  plain: { start: -1, weight: 1, pitch: 1, wet: 0.22, bubbles: 5, stretch: 0.062, ring: 1.15 },
  honey: { start: -2, weight: 0.83, pitch: 0.69, wet: 0.32, bubbles: 8, stretch: 0.156, ring: 1.95 },
  cherry: { start: 0, weight: 1, pitch: 0.96, wet: 0.56, bubbles: 16, stretch: 0.109, ring: 1.65 },
  raspberry: { start: 1, weight: 1, pitch: 1.33, wet: 0.39, bubbles: 36, stretch: 0.096, ring: 1.05 },
};

function noise(t: Tape, at: number, hz: number, to: number, attack: number, decay: number, gain: number, q = 1) {
  addNoise(t, at, attack + decay * 6, {
    freq: s => to + (hz - to) * Math.exp(-s / decay),
    gain: s => gain * Math.min(1, s / attack) * Math.exp(-s / decay),
    resonance: q,
  });
}

function bubbles(t: Tape, kind: keyof typeof liquid, at: number, size: number, length: number, amount: number) {
  const { pitch, wet, bubbles, ring } = liquid[kind];
  const r = t.random;
  for (let i = 0; i < bubbles * amount; i++) {
    const u = r() ** 1.6;
    const freq = pitchBetween(r, 290, 1440) * pitch * size * (1 + u);
    addBubble(t, at + u * length, {
      freq, ring: ring * between(r, 0.7, 1.4), rise: between(r, 0.07, 0.29),
      gain: wet * between(r, 0.28, 1) * (1 - u * 0.65),
    });
  }
}

function skin(t: Tape, kind: keyof typeof liquid) {
  const { pitch, stretch, ring } = liquid[kind];
  const r = t.random;
  const tear = between(r, 0.006, 0.014) / pitch;
  const hz = between(r, 760, 1140) * pitch;
  // The edge, a strand hanging on for a few ms, then two lips peeling apart.
  noise(t, 0, hz * 3.6, hz * 0.63, 0.00044, 0.006, 0.28);
  if (kind === "plain") {
    noise(t, tear, hz * 1.5, hz * 0.4, 0.0009, 0.011, 0.24, 2.1);
    addBell(t, tear, { freq: hz * 0.59, attack: 0.0012, decay: 0.011, gain: 0.56 });
    return;
  }
  addBubble(t, 0.0005, { freq: hz, gain: 0.78, ring: 1.4, rise: 0.23 });
  noise(t, tear, hz * 1.82, hz * 0.42, 0.0012, stretch * 0.18, 0.22, 1.7);
  addBubble(t, tear, { freq: hz * 0.51, gain: 0.91, ring, rise: 0.33 });
  addBubble(t, tear * 1.45, { freq: hz * 1.25, gain: 0.52, ring, rise: -0.048 });
  bubbles(t, kind, tear * 0.7, 1, stretch, 1);
  if (kind === "raspberry") noise(t, tear, 4600, 3000, 0.006, 0.043, 0.077);
}

function flesh(t: Tape, dry = false) {
  const hz = between(t.random, 105, 132);
  addThud(t, 0, {
    freq: hz, gain: 1, attack: 0.0022, decay: 0.048, drop: 1.22, dropTime: 0.018,
    swayRate: between(t.random, 11, 15), sway: 0.115,
  });
  noise(t, 0.005, hz * 4, hz * 1.4, 0.006, 0.04, 0.26, 2.2);
  if (!dry) addBubble(t, between(t.random, 0.035, 0.055), { freq: hz * 2.25, gain: 0.39, ring: 2.9, rise: 0.21 });
}

function drum(t: Tape, heavy: boolean) {
  addThud(t, 0, {
    freq: heavy ? 48.6 : 58.3, gain: 1, attack: 0.002, decay: heavy ? 0.21 : 0.073,
    drop: heavy ? 3.2 : 2.6, dropTime: heavy ? 0.04 : 0.013, swayRate: 0, sway: 0,
  });
  noise(t, 0, 1700, 270, 0.001, 0.016, 0.18);
  if (heavy) {
    noise(t, 0.009, 980, 155, 0.007, 0.16, 0.36);
    bubbles(t, "cherry", 0.025, 0.7, 0.52, 1.7);
  }
}

const root = 311.12698;
const timbres = {
  // Frequency, attack, decay, bite, tine, second harmonic, detune in Hz.
  keys: [root, 0.012, 0.41, 0.17, 2, 0.19, 1.12],
  bass: [root / 4, 0.008, 0.145, 0.45, 1, 0.43, 0],
  lead: [root, 0.004, 0.23, 0.46, 2, 0.21, 1.9],
  note: [root, 0.0018, 0.123, 0.64, 2.9, 0.28, 0],
  ring: [root, 0.003, 0.74, 0.31, 3.01, 0.18, 1.4],
  cloud: [root, 0.36, 0.97, 0.047, 2, 0.18, 1.5],
};

function key(t: Tape, name: keyof typeof timbres) {
  const [hz, attack, decay, bite, tine, harmonic, drift] = timbres[name];
  for (let i = 0; i < t.samples.length; i++) {
    const s = i / rate;
    const phase = s * 2 * Math.PI * hz;
    const bend = bite * Math.exp(-s / (0.16 * decay)) * Math.sin(phase * tine);
    const bell = Math.sin(phase + bend) + harmonic * Math.sin(2 * phase + bend);
    const double = drift ? 0.32 * Math.sin(phase + drift * s * 2 * Math.PI) : 0;
    const env = Math.min(1, s / attack) * Math.exp(-s / decay);
    t.samples[i] = (bell + double) * env;
  }
  if (name === "lead" || name === "note") {
    noise(t, 0, 2100, 510, 0.001, 0.009, 0.085);
    addBell(t, 0.001, { freq: hz * 4.07, gain: 0.195, attack: 0.002, decay: 0.028 });
  }
}

export function makeBank(seed: number) {
  const r = random(seed);
  const patch = (seconds: number, count: number, render: (t: Tape) => void, loop = false) =>
    Array.from({ length: count }, () => {
      const tape = createTape(rate, seconds, r, loop);
      render(tape);
      return finish(tape, 1);
    });
  const cut = (kind: keyof typeof liquid) => patch(0.3, 9, t => skin(t, kind));
  const instrument = (name: keyof typeof timbres) => patch(timbres[name][2] * 6, 1, t => key(t, name));
  return {
    plain: cut("plain"), honey: cut("honey"), cherry: cut("cherry"), raspberry: cut("raspberry"),
    body: patch(0.36, 6, flesh),
    pour: patch(0.72, 5, t => {
      noise(t, 0, 430, 1540, 0.017, 0.088, 0.28, 1.55);
      noise(t, 0.05, 1500, 380, 0.058, 0.13, 0.16);
      bubbles(t, "cherry", 0.009, 0.83, 0.61, 2.8);
    }),
    air: patch(1.73, 1, t => addNoise(t, 0, 1.73, {
      freq: s => 1190 + 105 * Math.sin(2 * Math.PI * 5 * s / 1.73),
      gain: () => 1, resonance: 1.65,
    }), true),
    toss: patch(0.31, 4, t => {
      noise(t, 0, 340, 1210, 0.048, 0.061, 0.37, 1.9);
      addBubble(t, 0.006, { freq: between(r, 155, 185), gain: 0.75, ring: 2.8, rise: 0.41 });
    }),
    warning: patch(touch.flare, 1, t => {
      for (const hz of [231, 244, 462, 693]) {
        addBell(t, 0, { freq: hz, gain: 230 / hz, attack: 0.003, decay: 0.041 });
      }
      noise(t, 0, 2050, 430, 0.001, 0.021, 0.32, 2.5);
    }),
    lift: patch(1.48, 1, t => {
      noise(t, 0, 185, 2600, 0.32, 0.32, 0.48, 1.65);
      for (const n of [0, 7, 14, 19]) {
        addBell(t, 0.035 * n, { freq: root * 2 ** (n / 12), gain: 0.27, attack: 0.085, decay: 0.33 });
      }
    }),
    heart: patch(0.84, 1, t => {
      for (const at of [0, 0.159]) {
        addThud(t, at, { freq: at ? 92 : 138, gain: at ? 0.76 : 1, attack: 0.011, decay: 0.106,
          drop: 0.83, dropTime: 0.081, swayRate: 6, sway: 0.028 });
      }
      noise(t, 0, 920, 160, 0.006, 0.1, 0.17, 2);
    }),
    fall: patch(1.38, 1, t => drum(t, true)), kick: patch(0.46, 1, t => drum(t, false)),
    hat: patch(0.135, 4, t => noise(t, 0, 6400, 3900, 0.002, between(r, 0.012, 0.024), 1, 0.85)),
    brush: patch(0.28, 3, t => {
      noise(t, 0.009, 2200, 800, 0.006, 0.042, 0.29);
      for (const at of [0, 0.008, 0.017]) noise(t, at, 1270, 900, 0.001, 0.008, 0.28);
      addBell(t, 0, { freq: 338, gain: 0.45, attack: 0.001, decay: 0.024 });
    }),
    note: instrument("note"), ring: instrument("ring"), cloud: instrument("cloud"),
    bass: instrument("bass"), keys: instrument("keys"), lead: instrument("lead"),
    dry: patch(0.36, 6, t => flesh(t, true)),
    rim: patch(0.265, 6, t => {
      const hz = between(r, 138, 202);
      addThud(t, 0, { freq: hz, gain: 1, attack: 0.002, decay: 0.036, drop: 1.3,
        dropTime: 0.015, swayRate: 17, sway: 0.071 });
      noise(t, 0, 2020, 520, 0.003, 0.015, 0.32, 1.3);
      addBubble(t, 0.004, { freq: hz * 3, gain: 0.59, ring: 2.8, rise: 0.27 });
      addBubble(t, 0.018, { freq: hz * 5, gain: 0.38, ring: 2, rise: 0.18 });
    }),
    settle: patch(0.593, 1, t => {
      addThud(t, 0, { freq: root / 4, gain: 1, attack: 0.004, decay: 0.084, drop: 0.91,
        dropTime: 0.021, swayRate: 0, sway: 0 });
      for (const n of [0.5, 1, 2]) {
        addBell(t, 0, { freq: root * n, gain: 0.24 / n, attack: 0.009, decay: 0.072 });
      }
    }),
    tick: patch(0.32, 1, t => {
      addBell(t, 0, { freq: root, gain: 1, attack: 0.001, decay: 0.045 });
      addBell(t, 0, { freq: root * 3, gain: 0.41, attack: 0.001, decay: 0.013 });
      addBubble(t, 0.003, { freq: root * 1.8, gain: 0.33, ring: 1.25, rise: 0.16 });
    }),
    heartbeat: patch(0.55, 1, t => {
      for (const at of [0, pulse.heartSecond / pulse.heartRate]) {
        addThud(t, at, { freq: at ? 98 : 78, attack: 0.014, decay: 0.045, drop: 0.42,
          gain: at ? 0.51 : 1, sway: 0, swayRate: 0 });
        addBell(t, at, { freq: at ? 196 : 156, gain: at ? 0.11 : 0.23, attack: 0.009, decay: 0.038 });
      }
    }),
    contact: patch(0.113, 3, t => {
      noise(t, 0, 900, 310, 0.005, 0.021, 0.19, 2.8);
      noise(t, 0.004, 1800, 1430, 0.003, 0.013, 0.067);
    }),
    crumble: patch(0.15, 4, t => {
      const pitch = between(r, 0.85, 1.17);
      for (const at of [0, 0.014, 0.043]) {
        const hz = pitch * 2350 / (1 + at * 32);
        noise(t, at, hz, hz * 0.48, 0.0007, 0.006, 0.46 - at * 4, 1.6);
      }
      addBell(t, 0.045, { freq: 257 * pitch, gain: 0.37, attack: 0.002, decay: 0.015 });
    }),
    step: patch(0.54, 1, t => {
      addBell(t, 0, { freq: root * 1.5, gain: 1, attack: 0.005, decay: 0.066 });
      addBell(t, 0, { freq: root * 3, gain: 0.18, attack: 0.004, decay: 0.034 });
      addBell(t, 0.074, { freq: root * 2, gain: 0.81, attack: 0.008, decay: 0.086 });
    }),
  };
}

export type Bank = ReturnType<typeof makeBank>;
export type Patch = keyof Bank;
