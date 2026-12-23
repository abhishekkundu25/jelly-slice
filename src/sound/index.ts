import type { GameEvent, Listener } from "../game/contract";
import { loadPlayer, Mixer, unit } from "./mix";
import { Score } from "./score";
import type { Bank } from "./tuning";

export interface Sound extends Listener {
  unlock(): void;
  button(): void;
  setMusic(level: number): void;
  setEffects(level: number): void;
  setMuted(muted: boolean): void;
  dispose(): void;
}

export function createSound(seed = Math.floor(Math.random() * 2 ** 32)): Sound {
  const levels = { music: 1, effects: 1, muted: false };
  const events = new AbortController();
  const options = { signal: events.signal, capture: true };
  let ctx: AudioContext | undefined;
  let worklet: boolean | undefined;
  let bank: Bank | undefined;
  let mixer: Mixer | undefined;
  let score: Score | undefined;
  let round: Extract<GameEvent, { kind: "round" }> | undefined;
  let pendingButton = false;

  function ready() {
    if (!ctx || !bank || worklet === undefined || events.signal.aborted) return;
    mixer = new Mixer(ctx, bank, seed, worklet, levels);
    bank = undefined;
    score = new Score(mixer, seed);
    const time = ctx.currentTime;
    if (round) score.hear([round], time);
    if (pendingButton) score.button(time);
    mixer.flush();
  }

  // The title can be loading while these are made. No audio device is opened here.
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Bank>) => {
    worker.terminate();
    bank = data;
    ready();
  };
  worker.postMessage(seed);

  function resume() {
    if (ctx && !document.hidden && ctx.state !== "running" && ctx.state !== "closed") {
      void ctx.resume().catch(() => {});
    }
  }

  function hide() {
    if (ctx?.state === "running") void ctx.suspend().catch(() => {});
  }

  function update() {
    if (ctx) mixer?.levels(levels, ctx.currentTime);
  }

  return {
    unlock() {
      if (events.signal.aborted) return;
      if (!ctx) {
        // Do this on the title gesture. Opening a device inside hear can cost an entire swipe.
        try {
          ctx = new AudioContext({ latencyHint: "interactive" });
        } catch {
          return;
        }
        ctx.onstatechange = resume;
        document.addEventListener("visibilitychange", () => document.hidden ? hide() : resume(), options);
        window.addEventListener("pagehide", hide, options);
        for (const event of ["pageshow", "focus", "pointerdown", "touchend", "keydown"]) {
          window.addEventListener(event, resume, options);
        }
        void loadPlayer(ctx).then(loaded => {
          worklet = loaded;
          ready();
        });
      }
      resume();
    },
    hear(batch) {
      if (!score || !ctx || !mixer) {
        for (const e of batch) if (e.kind === "round") round = e;
        return;
      }
      const now = ctx.currentTime;
      mixer.frame(now);
      score.hear(batch, now);
      mixer.flush();
    },
    button() {
      if (ctx && score && mixer) {
        mixer.frame(ctx.currentTime);
        score.button(ctx.currentTime);
        mixer.flush();
      } else pendingButton = true;
    },
    setMusic(level) {
      levels.music = unit(level);
      update();
    },
    setEffects(level) {
      levels.effects = unit(level);
      update();
    },
    setMuted(muted) {
      levels.muted = muted;
      update();
    },
    dispose() {
      events.abort();
      worker.terminate();
      if (ctx) {
        ctx.onstatechange = null;
        void ctx.close().catch(() => {});
      }
      bank = mixer = score = ctx = undefined;
    },
  };
}
