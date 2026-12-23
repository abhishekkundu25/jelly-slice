import { clamp, type Random } from "./dsp";
import { Larder, makeSound, RATE, type EventName, type Recipe } from "./larder";
import type { Loops } from "./loops";
import type { Samples } from "./sounds";

/** Every call takes the context time at which it should be heard, so that a test can script a scene. */
export interface Synth {
  /** Gives it the sounds that never end. Until then it has only the short ones. */
  setLoops(loops: Loops): void;
  impact(time: number, speed: number, size: number, pan: number): void;
  /** An impact is known to come at a time that is not here yet. */
  expectImpact(time: number, speed: number, size: number): void;
  poke(time: number, strength: number, pan: number): void;
  release(time: number, stretch: number, pan: number): void;
  tear(time: number, size: number, pan: number): void;
  part(time: number, size: number, pan: number): void;
  smash(time: number, strength: number, pan: number): void;
  setSquish(time: number, amount: number): void;
  setSlice(time: number, amount: number): void;
  setWobble(time: number, energy: number, size: number): void;
  setRewind(time: number, power: number, speed: number): void;
  resume(time: number): void;
  setHole(time: number, presence: number, feeding: number): void;
  gulp(time: number, size: number, pan: number): void;
  setGrinder(time: number, presence: number, load: number): void;
  gush(time: number, strength: number, pan: number): void;
  plop(time: number, pan: number): void;
  gravity(time: number, floating: boolean): void;
}

const MAX_VOICES = 12;
const MIN_IMPACT_SPEED = 0.2;

/** Seconds before the same event may sound again. */
const MIN_GAP: Record<EventName, number> = {
  impact: 0.06, poke: 0.07, release: 0.08, tear: 0.12, part: 0.12, smash: 0.15,
  resume: 0.3, gulp: 0.09, plop: 0.045, gravity: 0.3, tick: 0.05, gush: 0.12,
};

interface Heard {
  readonly time: number;
  readonly level: number;
}

/** Whether an event is heard after the last one of its kind. */
function isHeard(name: EventName, time: number, level: number, last: Heard | undefined): boolean {
  // A clearly louder hit may cut in early, otherwise a soft first touch would hide the real one.
  const gap = last && level > last.level * 1.7 ? 0.02 : MIN_GAP[name];
  return !last || time - last.time >= gap;
}

/** Returns null when it is too soft to be heard. */
function impactOf(speed: number, size: number): { level: number; recipe: Recipe } | null {
  if (!(speed > MIN_IMPACT_SPEED)) return null;
  const hardness = clamp(speed / 8, 0, 1);
  const weight = 0.35 + 0.65 * Math.pow(clamp(size, 0, 1), 0.35);
  return { level: 0.62 * Math.pow(hardness, 0.65) * weight, recipe: { name: "impact", amount: hardness, size } };
}

/** Dry signal with a short, dark tail: a small room with soft furnishings, heard from very close. */
function roomImpulse(ctx: BaseAudioContext, random: Random): AudioBuffer {
  const seconds = 0.32;
  const buffer = ctx.createBuffer(2, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let dull = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / ctx.sampleRate;
      const brightness = 0.32 * Math.exp(-t / 0.08) + 0.04;
      dull += brightness * (random() * 2 - 1 - dull);
      data[i] = dull * Math.min(1, t / 0.004) * Math.exp(-t / 0.055) * (1 - t / seconds);
    }
  }
  return buffer;
}

/** Linear up to 0.7, then bends so that nothing can pass 0.89 (-1 dBFS). */
function ceilingCurve(): Float32Array<ArrayBuffer> {
  const knee = 0.7;
  const room = 0.19;
  return Float32Array.from({ length: 2049 }, (_, i) => {
    const x = i / 1024 - 1;
    const over = Math.abs(x) - knee;
    return over <= 0 ? x : Math.sign(x) * (knee + room * Math.tanh(over / room));
  });
}

export function createSynth(
  ctx: BaseAudioContext,
  destination: AudioNode,
  random: Random = Math.random,
  larder = new Larder(),
): Synth {
  const bus = ctx.createGain();
  const air = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 5200, Q: 0.5 });
  const limiter = new DynamicsCompressorNode(ctx, { threshold: -10, knee: 8, ratio: 12, attack: 0.002, release: 0.14 });
  const ceiling = new WaveShaperNode(ctx, { curve: ceilingCurve() });
  const room = new ConvolverNode(ctx, { buffer: roomImpulse(ctx, random) });
  const roomSend = new GainNode(ctx, { gain: 0.16 });
  bus.connect(air);
  bus.connect(roomSend).connect(room).connect(air);
  air.connect(limiter).connect(ceiling).connect(destination);

  const voices: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  const lastHeard = new Map<EventName, Heard>();
  let lastExpected: Heard | undefined;

  function toBuffer(samples: Samples): AudioBuffer {
    const buffer = ctx.createBuffer(1, samples.length, RATE);
    buffer.copyToChannel(samples, 0);
    return buffer;
  }

  function play(name: EventName, time: number, level: number, pan: number, amount = 0, size = 0) {
    if (!isHeard(name, time, level, lastHeard.get(name))) return;
    lastHeard.set(name, { time, level });

    const recipe = { name, amount, size };
    const start = (samples: Samples) => sound(samples, time, level, pan);
    if (!larder.request(recipe, start)) start(makeSound(recipe, random));
  }

  function sound(samples: Samples, time: number, level: number, pan: number) {
    const source = new AudioBufferSourceNode(ctx, { buffer: toBuffer(samples) });
    const gain = new GainNode(ctx, { gain: level });
    const panner = new StereoPannerNode(ctx, { pan: clamp(pan, -1, 1) * 0.6 });
    source.connect(gain).connect(panner).connect(bus);
    source.start(time);

    const voice = { source, gain };
    voices.push(voice);
    source.onended = () => {
      panner.disconnect();
      const index = voices.indexOf(voice);
      if (index >= 0) voices.splice(index, 1);
    };
    if (voices.length > MAX_VOICES) {
      const oldest = voices.shift()!;
      oldest.gain.gain.setTargetAtTime(0, time, 0.012);
      oldest.source.stop(time + 0.08);
    }
  }

  function createLayer(samples: Samples, brightest: number) {
    const source = new AudioBufferSourceNode(ctx, { buffer: toBuffer(samples), loop: true });
    const tone = new BiquadFilterNode(ctx, { type: "lowpass", frequency: brightest, Q: 0.4 });
    const gain = new GainNode(ctx, { gain: 0 });
    source.connect(tone).connect(gain).connect(bus);
    source.start(0, (random() * samples.length) / RATE);
    let silent = true;
    return (time: number, level: number, brightness: number, speed: number) => {
      if (silent && level < 0.0005) return;
      silent = level < 0.0005;
      gain.gain.cancelScheduledValues(time);
      gain.gain.setTargetAtTime(level, time, level > 0 ? 0.03 : 0.07);
      // Falls silent by itself if the page stops sending frames.
      gain.gain.setTargetAtTime(0, time + 0.3, 0.08);
      tone.frequency.setTargetAtTime(brightest * brightness, time, 0.05);
      source.playbackRate.setTargetAtTime(speed, time, 0.08);
    };
  }

  const createLayers = (loops: Loops) => ({
    squish: createLayer(loops.squish, 2400),
    slice: createLayer(loops.slice, 2000),
    wobble: createLayer(loops.wobble, 600),
    shimmerBack: createLayer(loops.shimmer.slice().reverse(), 2200),
    shimmerOn: createLayer(loops.shimmer, 2200),
    rumble: createLayer(loops.rumble, 400),
    growl: createLayer(loops.growl, 900),
    motor: createLayer(loops.motor, 2200),
    mash: createLayer(loops.squish, 1800),
  });
  let layers: ReturnType<typeof createLayers> | null = null;

  let clock = { time: 0, hand: 0 };

  return {
    setLoops: (loops) => void (layers = createLayers(loops)),
    impact(time, speed, size, pan) {
      const impact = impactOf(speed, size);
      if (impact) play("impact", time, impact.level, pan, impact.recipe.amount, size);
    },
    expectImpact(time, speed, size) {
      const impact = impactOf(speed, size);
      if (!impact) return;
      const { level, recipe } = impact;
      const heard = lastHeard.get("impact");
      const last = lastExpected && (!heard || lastExpected.time > heard.time) ? lastExpected : heard;
      if (!isHeard("impact", time, level, last)) return;
      lastExpected = { time, level };
      larder.expect(recipe);
    },
    poke(time, strength, pan) {
      const s = clamp(strength, 0, 1);
      play("poke", time, 0.12 + 0.22 * s, pan, s);
    },
    release(time, stretch, pan) {
      const s = clamp(stretch, 0, 1);
      play("release", time, 0.16 + 0.26 * s, pan, s);
    },
    tear(time, size, pan) {
      play("tear", time, 0.28 + 0.2 * clamp(size, 0, 1), pan, size);
    },
    part(time, size, pan) {
      play("part", time, 0.16 + 0.14 * clamp(size, 0, 1), pan, size);
    },
    smash(time, strength, pan) {
      const s = clamp(strength, 0, 1);
      play("smash", time, 0.42 + 0.36 * s, pan, s);
    },
    setSquish(time, amount) {
      const a = clamp(amount, 0, 1);
      layers?.squish(time, 0.2 * Math.pow(a, 1.3), 0.3 + 0.7 * a, 0.8 + 0.35 * a);
    },
    setSlice(time, amount) {
      const a = clamp(amount, 0, 1);
      layers?.slice(time, 0.12 * Math.pow(a, 1.2), 0.45 + 0.55 * a, 0.85 + 0.25 * a);
    },
    setWobble(time, energy, size) {
      const e = clamp(energy, 0, 1);
      layers?.wobble(time, 0.05 * Math.pow(e, 1.5), 0.6 + 0.4 * e, clamp(Math.pow(clamp(size, 0.03, 1), -0.2), 1, 1.8));
    },
    setRewind(time, power, speed) {
      const p = clamp(power, 0, 1);
      const pace = Math.min(6, Math.abs(speed));
      const level = 0.2 * Math.pow(p, 1.4) * (0.45 + 0.55 * Math.min(1, pace));
      const pitch = 0.62 * Math.pow(2, 0.42 * Math.min(pace, 3.5));
      const brightness = 0.35 + 0.65 * Math.min(1, pace / 2.5);
      layers?.shimmerBack(time, speed >= 0 ? level : 0, brightness, pitch);
      layers?.shimmerOn(time, speed < 0 ? level : 0, brightness, pitch);

      const passed = Math.min(0.1, time - clock.time);
      const hand = clock.hand + passed * Math.min(15, 4.2 * pace) * (p > 0.15 ? 1 : 0);
      if (Math.floor(hand) > Math.floor(clock.hand)) {
        play("tick", time, 0.1 * p * (Math.floor(hand) % 2 ? 1 : 0.7), 0);
      }
      clock = { time, hand };
    },
    resume(time) {
      play("resume", time, 0.56, 0);
    },
    setHole(time, presence, feeding) {
      const p = clamp(presence, 0, 1);
      const f = clamp(feeding, 0, 1) * p;
      layers?.rumble(time, 0.13 * p + 0.07 * f, 0.6 + 0.4 * f, 0.9 + 0.2 * f);
      layers?.growl(time, 0.15 * Math.pow(f, 1.2), 0.4 + 0.6 * f, 0.85 + 0.25 * f);
    },
    gulp(time, size, pan) {
      play("gulp", time, 0.28 + 0.14 * Math.sqrt(clamp(size, 0, 1)), pan, size);
    },
    setGrinder(time, presence, load) {
      const p = clamp(presence, 0, 1);
      const l = clamp(load, 0, 1) * p;
      layers?.motor(time, 0.075 * p * (1 + 0.5 * l), 0.35 + 0.35 * p + 0.3 * l, (0.35 + 0.65 * p) * (1 - 0.3 * l));
      layers?.mash(time, 0.17 * Math.pow(l, 1.2), 0.5 + 0.5 * l, 0.72 + 0.12 * l);
    },
    gush(time, strength, pan) {
      play("gush", time, 0.3 + 0.12 * strength, pan);
    },
    plop(time, pan) {
      play("plop", time, 0.15 + 0.05 * random(), pan);
    },
    gravity(time, floating) {
      play("gravity", time, 0.22, 0, +floating);
    },
  };
}
