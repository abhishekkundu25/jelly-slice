import "./style.css";
import { next, openUp } from "./app/loading";
import { orderMoulds, prepareMoulds } from "./arena/moulds";
import { openArena } from "./arena/page";
import type { MouldId } from "./core/types";
import type { Command, GameEvent, Spot } from "./game/contract";
import { fieldOf } from "./game/field";
import { seedOfDay } from "./game/records";
import { createRules } from "./game/rules";
import { createSound } from "./sound";
import { createUi, shapeOf } from "./ui";
import { Flow, type Mode } from "./ui/flow";
import { Lobby, START } from "./ui/lobby";
import { buzzFor, keepStill } from "./ui/phone";
import { placesOf } from "./ui/places";
import { readSettings, safely, writeSettings, type Settings } from "./ui/settings";

/** In the order in which they are needed. The first one waits on the title. */
const MOULDS: readonly MouldId[] = [START.mould, "cube", "ring", "dome", "wheel", "wedge", "bear", "star", "heart", "bunny", "duck", "octopus"];
const RECORDS = "jelly-slice.records";
/** A frame that took longer than this makes the game slower, and nobody loses a jelly to it. */
const LONGEST = 1 / 30;
/** Milliseconds in which the first jelly has to come from the other thread. */
const PATIENCE = 250;
/** The music while the game stands still. */
const HUSHED = 0.3;

const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const keep = safely(() => localStorage);
const settings = readSettings(keep, matchMedia("(prefers-reduced-motion: reduce)").matches);
const ready = new Set<MouldId>();
const firstMould = orderMoulds(MOULDS, ready);

await next("stage");
const page = openArena(canvas, []), { arena } = page;
await next("jelly");
// It is nearly there by now. If not, it is made here.
await Promise.race([firstMould, new Promise((done) => setTimeout(done, PATIENCE))]);
prepareMoulds([START.mould]);
await next("page");
const rules = createRules({ read: () => keep.read(RECORDS), write: (text) => keep.write(RECORDS, text) });
const sound = createSound();
const lobby = new Lobby(arena, ready);

const today = (): number => {
  const now = new Date();
  return seedOfDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
};
/** The picture for which the rules have written the round. */
let written: Spot = arena.half;
/** The best score when the round began, and which round it was. */
let before = 0, played: Mode = "main";

function setLevels(changed: Settings, isHushed: boolean): void {
  sound.setMusic(changed.music * (isHushed ? HUSHED : 1));
  sound.setEffects(changed.effects);
  sound.setMuted(changed.muted);
}

function begin(mode: Mode): void {
  const seed = mode === "daily" ? today() : Math.floor(Math.random() * 1e9);
  before = rules.records.bestOf(mode, seed);
  played = mode;
  written = arena.half;
  lobby.leave();
  rules.start(mode === "daily" ? mode : rules.records.rounds === 0 ? "first" : "main", seed, written);
}

/** Puts out what can be cut to start a round. */
function gather(isTitle: boolean): void {
  // There is one choice more for who knows the game, and for who has just made it.
  const daily = isTitle ? rules.records.rounds > 0 : played === "daily", best = rules.records.bestOf("daily", today());
  lobby.open(places(), { isThere: isTitle, daily, passing: isTitle });
  ui.invite(isTitle, daily ? (best ? `Today: ${best}` : "Today") : null);
}

const places = () => placesOf(shapeOf(innerWidth, innerHeight), arena.half);

const flow = new Flow({
  open() {
    lobby.leave();
    ui.leave();
  },
  begin,
  recover: () => arena.do({ kind: "time", pace: 1, over: 0.3 }),
  gather: () => gather(false),
  halt(on) {
    setLevels(settings, on);
    ui.halt(on, true);
    if (on) return;
    // The blade does not cut what it went over in the meantime.
    const { blade } = arena, { down, at } = blade;
    blade.start(at);
    if (!down) blade.end();
  },
  count: (left) => ui.count(left),
});

const ui = createUi(document.querySelector<HTMLElement>("#ui")!, settings, () => arena.half, {
  onPress: () => sound.button(),
  onPause: () => flow.pause(),
  onResume: () => flow.resume(),
  onStart: strokeThrough,
  onSettings(changed) {
    writeSettings(keep, changed);
    setLevels(changed, flow.halted !== "no");
  },
  onRecord: party,
});

/** Cuts the jelly that waits, for somebody who cannot swipe, or only taps. */
function strokeThrough(mode: Mode): void {
  sound.unlock();
  const at = flow.scene === "lobby" && flow.halted === "no" ? lobby.where(mode) : null;
  if (!at || arena.blade.down) return;
  // Not so far that it goes through the other one.
  const reach = mode === "daily" ? 1.2 : 2.6, way = (t: number): Spot => ({ x: at.x + reach * t, y: at.y + 0.35 * reach * t });
  arena.stroke("start", way(-1));
  for (let i = -3; i <= 4; i++) arena.stroke("move", way(i / 4));
  arena.stroke("end", way(1));
}

/** A new record: a fountain of jellies, to be cut or only to be looked at. */
function party(): void {
  if (settings.calm) return;
  const flavours = ["rainbow", "lime", "sunset", "blueberry", "orange"], { half } = arena;
  flavours.forEach((flavour, i) => {
    const u = i / 2 - 1;
    arena.do({
      kind: "toss",
      toss: {
        id: partyId++, mould: i % 2 ? "cube" : "star", flavour, liquid: null, size: 0.55, spin: u, hazard: false, delay: 0.09 * i,
        from: { x: 0.2 * u * half.x, y: -half.y - 0.7 }, peak: { x: 0.6 * u * half.x, y: (0.55 - 0.3 * Math.abs(u)) * half.y },
      },
    });
  });
}
let partyId = 800_001;

/** The window can get another shape in the middle of a round, and then everything still has to fly inside of it. */
function fitted(command: Command): Command {
  if (command.kind !== "toss" || written === arena.half) return command;
  const then = fieldOf(written), now = fieldOf(arena.half), { toss } = command;
  const x = (now.wide * now.metres) / (then.wide * then.metres), y = now.metres / then.metres, size = (now.radius * now.metres) / (then.radius * then.metres);
  const move = (at: Spot): Spot => ({ x: at.x * x, y: at.y * y });
  return { kind: "toss", toss: { ...toss, from: move(toss.from), peak: move(toss.peak), size: toss.size * size } };
}

/** Lets the world go on by so many seconds. */
function advance(real: number): void {
  const happened = page.frame(real), answer = rules.step(real, happened);
  for (const command of answer.commands) {
    // What was cut to start the round falls out of the picture by itself.
    if (command.kind !== "clear") arena.do(fitted(command));
  }
  const events: readonly GameEvent[] = [...happened, ...answer.events];
  const cut = lobby.step(happened);
  if (cut) flow.cut(cut);
  sound.hear(events, real);
  ui.hear(events);
  if (settings.buzz) {
    const buzz = buzzFor(events);
    if (buzz) navigator.vibrate?.(buzz);
  }
  if (!events.some((event) => event.kind === "round" && event.phase === "over")) return;
  flow.over();
  ui.finish({ tally: rules.tally, broken: rules.broken, before, best: rules.records.best, isDaily: played === "daily" });
}

function arrange(): void {
  const { start, day } = places();
  ui.place(shapeOf(innerWidth, innerHeight), start.at, day.at);
  lobby.move(places());
  // A picture that stands still would be empty now.
  if (flow.halted !== "no") requestAnimationFrame(() => page.frame(0));
}
addEventListener("resize", arrange);

const isBusy = () => flow.scene === "play" || flow.scene === "opening";
document.addEventListener("visibilitychange", () => document.hidden && isBusy() && flow.pause());
for (const type of ["blur", "pagehide"]) addEventListener(type, () => isBusy() && flow.pause());
screen.orientation?.addEventListener("change", () => isBusy() && flow.pause());

/** Where a press began, to tell a tap from a swipe. */
let pressed: { x: number; y: number; time: number } | null = null;
addEventListener("pointerdown", ({ clientX: x, clientY: y, timeStamp: time }) => {
  sound.unlock();
  pressed = { x, y, time };
}, { capture: true });
addEventListener("pointerup", ({ clientX: x, clientY: y, timeStamp: time, target }) => {
  if (!pressed || target !== canvas || time - pressed.time > 350 || Math.hypot(x - pressed.x, y - pressed.y) > 10) return;
  if (ui.isPause(x, y)) flow.pause();
  // Who taps sees how it is done.
  else strokeThrough(lobby.nearest(arena.blade.at));
});
keepStill(canvas);

const isDriven = new URLSearchParams(location.search).has("driven");
let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const real = Math.min(LONGEST, Math.max(0, (now - last) / 1000));
  last = now;
  const world = flow.step(real, arena.blade.down);
  if (world > 0) advance(world);
  ui.frame(real, world);
}

setLevels(settings, false);
arrange();
await next("first");
if (!isDriven) {
  gather(true);
  // The first pictures take longest, and nobody has to see that.
  for (let i = 0; i < 2; i++) advance(1 / 60);
  last = performance.now();
  requestAnimationFrame(frame);
}
performance.mark("ready");
openUp();
if (import.meta.env.PROD) void navigator.serviceWorker?.register("./sw.js").catch(() => {});

if (import.meta.env.DEV) Object.assign(window, { page, arena, rules, flow, ui, lobby });
