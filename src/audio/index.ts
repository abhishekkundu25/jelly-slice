import { Larder } from "./larder";
import { renderLoops, type Loops } from "./loops";
import { createSynth, type Synth } from "./synth";

export interface Audio {
  /** Sounds that are ready before they are heard, once somebody makes them. Without, each is made on the spot. */
  readonly larder: Larder;
  /** jelly will land in so many seconds, with the numbers that `impact` will get */
  expectImpact(seconds: number, speed: number, size: number): void;
  /** this sound may come soon for a piece of this size */
  expect(sound: "tear" | "part" | "gulp", size: number): void;
  /** What sounds without end while something goes on. Without `loops` they are made here, which takes a while. */
  setLoops(loops?: Loops): void;
  /** call on the first user gesture; safe to call again */
  unlock(): void;
  setMuted(muted: boolean): void;
  /** jelly lands or knocks; speed in units/s (0.5 soft, 8 hard), size 0..1 is the piece's volume relative to a whole jelly, pan -1..1 */
  impact(speed: number, size: number, pan: number): void;
  poke(strength: number, pan: number): void;
  /** the moment a grab lets go: a wet pluck */
  release(stretch: number, pan: number): void;
  tear(size: number, pan: number): void;
  /** the pieces come apart after a cut */
  part(size: number, pan: number): void;
  /** continuous layers, called every frame, 0..1, smoothed internally */
  setSquish(amount: number): void;
  setSlice(amount: number): void;
  smash(strength: number, pan: number): void;
  /** the blade meets the stone table, soft */
  /** continuous, 0..1: a barely audible low jiggle */
  wobble(energy: number, size: number): void;
  /** The time stone. `power` 0..1 is continuous; `speed` is seconds rewound per second, negative when scrubbing forwards. */
  setRewind(power: number, speed: number): void;
  /** time runs on again: a deep, satisfying release */
  resume(): void;
  /** continuous, 0..1: the black hole's rumble; `feeding` 0..1 while it swallows */
  setHole(presence: number, feeding: number): void;
  /** the hole swallowed a piece */
  gulp(size: number, pan: number): void;
  /** continuous: the motor (`presence`) and jelly between the rollers (`load`), 0..1 */
  setGrinder(presence: number, load: number): void;
  /** liquid runs out of a jelly; strength 0..1 */
  gush(strength: number, pan: number): void;
  /** one little cube drops out of the grinder */
  plop(pan: number): void;
  /** true when everything starts to float, false when weight comes back */
  gravity(floating: boolean): void;
}

export function createAudio(): Audio {
  // It must exist before the first touch. The browser keeps it suspended until then.
  const ctx = new AudioContext({ latencyHint: "interactive" });
  const volume = new GainNode(ctx, { gain: 1 });
  volume.connect(ctx.destination);
  const larder = new Larder();
  const synth = createSynth(ctx, volume, Math.random, larder);
  let unlocked = false;
  let muted = false;

  const send = (event: (synth: Synth, time: number) => void) => {
    if (unlocked && !muted) event(synth, ctx.currentTime);
  };

  return {
    larder,
    setLoops: (loops = renderLoops()) => synth.setLoops(loops),
    expectImpact: (seconds, speed, size) => send((s, t) => s.expectImpact(t + seconds, speed, size)),
    expect: (name, size) => send(() => larder.expect({ name, amount: size, size: 0 })),
    unlock() {
      unlocked = true;
      if (ctx.state !== "running") void ctx.resume();
    },
    setMuted(value) {
      muted = value;
      volume.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.02);
    },
    impact: (speed, size, pan) => send((s, t) => s.impact(t, speed, size, pan)),
    poke: (strength, pan) => send((s, t) => s.poke(t, strength, pan)),
    release: (stretch, pan) => send((s, t) => s.release(t, stretch, pan)),
    tear: (size, pan) => send((s, t) => s.tear(t, size, pan)),
    part: (size, pan) => send((s, t) => s.part(t, size, pan)),
    smash: (strength, pan) => send((s, t) => s.smash(t, strength, pan)),
    setSquish: (amount) => send((s, t) => s.setSquish(t, amount)),
    setSlice: (amount) => send((s, t) => s.setSlice(t, amount)),
    wobble: (energy, size) => send((s, t) => s.setWobble(t, energy, size)),
    setRewind: (power, speed) => send((s, t) => s.setRewind(t, power, speed)),
    resume: () => send((s, t) => s.resume(t)),
    setHole: (presence, feeding) => send((s, t) => s.setHole(t, presence, feeding)),
    gulp: (size, pan) => send((s, t) => s.gulp(t, size, pan)),
    setGrinder: (presence, load) => send((s, t) => s.setGrinder(t, presence, load)),
    gush: (strength, pan) => send((s, t) => s.gush(t, strength, pan)),
    plop: (pan) => send((s, t) => s.plop(t, pan)),
    gravity: (floating) => send((s, t) => s.gravity(t, floating)),
  };
}
