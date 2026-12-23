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
  let bank: Bank | undefined;
  let worklet: boolean | undefined;
  let mixer: Mixer | undefined;
  let score: Score | undefined;
  let background = false;
  let pendingButton = false;
  const pending = new Map<string, GameEvent>();

  // Keep state across a call, without playing every missed swipe on return.
  function hear(batch: readonly GameEvent[]) {
    if (!ctx || !mixer || !score || background || ctx.state !== "running") {
      for (const e of batch) {
        if (e.kind === "round") pending.clear();
        if (e.kind === "round" || e.kind === "heat" || e.kind === "rush") pending.set(e.kind, e);
      }
      return;
    }
    const now = ctx.currentTime;
    mixer.frame(now);
    if (pending.size) {
      score.hear([...pending.values()], now);
      pending.clear();
    }
    if (pendingButton) {
      score.button(now);
      pendingButton = false;
    }
    score.hear(batch, now);
    mixer.flush();
  }

  function ready() {
    if (!ctx || !bank || worklet === undefined || events.signal.aborted) return;
    mixer = new Mixer(ctx, bank, seed, worklet, levels);
    bank = undefined;
    score = new Score(mixer, seed);
    if (!pending.has("round")) score.title(ctx.currentTime);
    hear([]);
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
    if (ctx && !background && !document.hidden && ctx.state !== "running" && ctx.state !== "closed") {
      void ctx.resume().catch(() => {});
    }
  }

  function hide() {
    background = true;
    if (ctx?.state === "running") void ctx.suspend().catch(() => {});
  }

  function show() {
    background = false;
    resume();
  }

  function update() {
    if (ctx) mixer?.levels(levels, ctx.currentTime);
  }

  return {
    hear,
    unlock() {
      if (events.signal.aborted) return;
      if (!ctx) {
        // Do this on the title gesture. Opening a device inside hear can cost an entire swipe.
        try {
          ctx = new AudioContext({ latencyHint: "interactive" });
        } catch {
          return;
        }
        ctx.onstatechange = () => ctx?.state === "running" ? hear([]) : resume();
        document.addEventListener("visibilitychange", () => document.hidden ? hide() : show(), options);
        window.addEventListener("pagehide", hide, options);
        window.addEventListener("pageshow", show, options);
        for (const event of ["focus", "pointerdown", "touchend", "keydown"]) {
          window.addEventListener(event, resume, options);
        }
        void loadPlayer(ctx).then(loaded => {
          worklet = loaded;
          ready();
        });
      }
      resume();
    },
    button() {
      pendingButton = true;
      hear([]);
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
