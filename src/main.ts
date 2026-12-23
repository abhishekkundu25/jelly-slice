import "./style.css";
import { next, openUp } from "./app/loading";
import { keepFresh } from "./app/version";
import { openArena } from "./arena/page";
import type { MouldId } from "./core/types";
import type { Command, GameEvent, Spot } from "./game/contract";
import { fieldOf } from "./game/field";
import { createRules } from "./game/rules";
import { createSound } from "./sound";
import { createUi, shapeOf, type DayOffer } from "./ui";
import { number } from "./ui/card";
import { seedNow, weekFrom } from "./ui/days";
import { doneName, hardestOf } from "./ui/feats";
import { Flow, type Mode, type Scene } from "./ui/flow";
import { Lobby, START } from "./ui/lobby";
import { buzzFor, keepStill } from "./ui/phone";
import { Photo } from "./ui/photo";
import { fountainOf, placesOf } from "./ui/places";
import { readSettings, safely, writeSettings, type Settings } from "./ui/settings";

/** In the order in which they are needed. The first one waits on the title. */
const MOULDS: readonly MouldId[] = [START.mould, "cube", "ring", "dome", "wheel", "wedge", "bear", "star", "heart", "bunny", "duck", "octopus", "burr", "roll", "egg", "avocado", "cat", "medusa", "cake", "planet"];
const RECORDS = "jelly-slice.records";
/** Remembers which browser loses the GPU over the full jelly, until there is another version of it. */
const PLAIN = "jelly-slice.plain";
/** A frame that took longer than this makes the game slower, and nobody loses a jelly to it. */
const LONGEST = 1 / 30;
/** Milliseconds after which one may play although the arena is not warm yet. */
const PATIENCE = 4000;
/** How slow the world is while one looks at what cost the last heart. */
const HELD = 0.12;
/** Metres in a second with which things are sent off: what still flies at the end of a round, and what is there when one opens. */
const OFF = { end: 14, start: 5 } as const;
/** Milliseconds and pixels up to which a press is a tap. */
const TAP = { time: 350, way: 10 } as const;

const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const keep = safely(() => localStorage);
const settings = readSettings(keep, matchMedia("(prefers-reduced-motion: reduce)").matches);
await next("stage");
const page = openArena(canvas, MOULDS, keep.read(PLAIN) === navigator.userAgent), { arena } = page;
await next("page");
const rules = createRules({ read: () => keep.read(RECORDS), write: (text) => keep.write(RECORDS, text) });
const sound = createSound();
const lobby = new Lobby(arena);

/** The picture for which the rules have written the round. */
let written: Spot = arena.half;
/** The best score when the round began, and which round it was. */
let before = 0, played: Mode = "main";
/** The day of its round, which may be over only after midnight. */
let begun = 0;

function setLevels(changed: Settings): void {
  sound.setMusic(changed.music);
  sound.setEffects(changed.effects);
  sound.setMuted(changed.muted);
}

function begin(mode: Mode): void {
  begun = seedNow();
  const seed = mode === "daily" ? begun : Math.floor(Math.random() * 1e9);
  before = rules.records.bestOf(mode, seed);
  played = mode;
  // The rim of the world tells when one has lasted longer than in the best round. That of the day has no such time.
  page.show.record = mode === "daily" ? null : rules.records.bestSeconds;
  written = arena.half;
  lobby.leave();
  photo.reset();
  rules.start(mode === "daily" ? mode : rules.records.rounds === 0 ? "first" : "main", seed, written);
}

/** Whether the jelly of the day is there: always on the title, for who knows the game, and else until its round was played. */
const isDayOpen = (isTitle: boolean): boolean => rules.records.rounds > 0 && (isTitle || rules.records.dayOf(seedNow()) === null);

/** Puts out what can be cut to start a round. */
function gather(isTitle: boolean): void {
  lobby.open(places(), { isThere: isTitle, daily: isDayOpen(isTitle), passing: isTitle });
}

/** From now on it can be cut. */
function arm(isTitle: boolean): void {
  page.sharpen(true);
  const { score } = rules.records.best;
  ui.invite(isTitle, isTitle && score ? `Best ${number(score)}` : "", isDayOpen(isTitle) ? offer(isTitle) : null, rules.steps.done.filter(Boolean).length);
}

function offer(isTitle: boolean): DayOffer {
  const [yesterday, score] = rules.records.weekOf(seedNow()).slice(-2).map((day) => day.score) as [number | null, number | null];
  if (score !== null) return { name: `Today ${number(score)}`, text: yesterday === null ? "" : `yesterday ${number(yesterday)}` };
  // A card has to be read in a moment, and says only what it is.
  return { name: "Today's round", text: isTitle ? "once, the same for all" : "" };
}

const places = () => placesOf(shapeOf(innerWidth, innerHeight), arena.half);

const flow = new Flow({
  open() {
    lobby.leave();
    // Nothing of the title or of a party gets into the round.
    lobby.sweep(OFF.start);
    ui.leave();
  },
  begin,
  hold() {
    arena.do({ kind: "time", pace: HELD, over: 0.12 });
    ui.hold(lostAt);
  },
  show() {
    page.sharpen(false);
    arena.do({ kind: "time", pace: 1, over: 0.1 });
    lobby.sweep(OFF.end);
    return ui.finish({ tally: rules.tally, broken: rules.broken, before, best: rules.records.best, done: hardestOf(rules.steps.fresh.map(({ id }) => id)), next: rules.steps.next?.text ?? null, day: played === "daily" ? { week: weekFrom(rules.records.weekOf(begun)), counts: !rules.isPractice } : null }, photo.count);
  },
  gather() {
    // What the rules had ordered for later does not come any more.
    arena.do({ kind: "clear" });
    gather(false);
  },
  arm: () => arm(false),
  halt(on) {
    if (on) sound.pause();
    ui.halt(on, true);
    page.halt(on);
    if (!on) sound.resume();
  },
  count: (left) => ui.count(left),
});

const photo = new Photo(canvas, () => arena.half);
/** Where the last heart was lost. */
let lostAt: Spot = { x: 0, y: 0 };

const ui = createUi(document.querySelector<HTMLElement>("#ui")!, settings, () => arena.half, photo.picture, {
  onPress: () => sound.button(),
  onPause: () => flow.pause(),
  onResume: () => flow.resume(),
  onStart: strokeThrough,
  onSettings(changed) {
    writeSettings(keep, changed);
    page.show.still = changed.calm;
    setLevels(changed);
  },
  onRecord: party,
});

/** A stroke that no hand made: so far to both sides of a place, a little upwards. */
function strokeAt(at: Spot, reach: number): void {
  if (arena.blade.down) return;
  const way = (t: number): Spot => ({ x: at.x + reach * t, y: at.y + 0.35 * reach * t });
  page.stroke("start", way(-1));
  for (let i = -3; i <= 4; i++) page.stroke("move", way(i / 4));
  page.stroke("end", way(1));
}

/** Cuts the jelly that waits, for somebody who cannot swipe, or only taps. */
function strokeThrough(mode: Mode): void {
  sound.unlock();
  const at = flow.scene === "lobby" && flow.halted === "no" ? lobby.where(mode) : null;
  // Not so far that it goes through the other one.
  if (at) strokeAt(at, mode === "daily" ? 1.2 : 2.6);
}

/** A tap cuts what is under it, but only that, and where the finger is and not where it would be best. */
function tap(at: Spot): void {
  const under = arena.under(at);
  if (under) strokeAt({ x: under.x, y: at.y }, 1.15 * under.reach);
}

/** A new record: a fountain of jellies, to be cut or only to be looked at. */
function party(): void {
  if (settings.calm) return;
  // Nothing that means something in a round, so no stars and nothing golden.
  const flavours = ["lime", "orange", "blueberry", "dragon"], moulds = ["ring", "dome", "wheel"] as const, { half } = arena;
  fountainOf(shapeOf(innerWidth, innerHeight), half).forEach((peak, i) => {
    arena.do({
      kind: "toss",
      toss: {
        id: partyId++, mould: moulds[i % moulds.length]!, flavour: flavours[i % flavours.length]!, liquid: null, size: 0.55, spin: i / 2 - 0.75, hazard: false, delay: 0.09 * i,
        // Nearly straight up, or it would cross the words on its way.
        from: { x: 0.94 * peak.x, y: -half.y - 0.7 }, peak,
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

/** Lets the world go on by so many seconds. The last picture was `gap` seconds ago, which can be longer. */
function advance(real: number, gap = real): void {
  const happened = page.frame(real, gap);
  photo.look(real);
  const answer = rules.step(real, happened);
  for (const command of answer.commands) {
    // What was cut to start the round falls out of the picture by itself.
    if (command.kind !== "clear") arena.do(fitted(command));
  }
  const events: readonly GameEvent[] = [...happened, ...answer.events];
  const cut = lobby.step(happened);
  if (cut) flow.cut(cut);
  if (flow.scene === "play") photo.hear(events);
  page.show.hear(answer.events, 0);
  sound.hear(events, real);
  ui.hear(events);
  if (settings.buzz) {
    const buzz = buzzFor(events);
    if (buzz) navigator.vibrate?.(buzz);
  }
  for (const event of events) {
    if (event.kind === "miss" || event.kind === "ouch") lostAt = event.at;
    if (event.kind === "step") ui.praise(doneName(event.id));
    if (event.kind === "round" && event.phase === "over") flow.over();
  }
}

/** A picture that stands still is not drawn again by itself. */
const redraw = () => flow.halted !== "no" && requestAnimationFrame(() => page.frame(0));

function arrange(): void {
  const { start, day } = places();
  ui.place(shapeOf(innerWidth, innerHeight), start.at, day.at);
  lobby.move(places());
  redraw();
}
/** Milliseconds that a browser has to give the GPU back to a page that can be seen, and then to draw everything again. */
const GPU_BACK = 4000, GPU_LONG = 60_000;
canvas.addEventListener("webglcontextlost", () => {
  if (page.stage.isPlain) keep.write(PLAIN, navigator.userAgent);
  if (isBusy()) flow.pause();
  let waited = 0;
  const wait = setInterval(() => {
    if (page.stage.isAlive) {
      clearInterval(wait);
      redraw();
    } else if (!document.hidden && (waited += 100) >= (canvas.getContext("webgl2")?.isContextLost() ? GPU_BACK : GPU_LONG)) {
      // Some never do, and then only a new page helps.
      clearInterval(wait);
      location.reload();
    }
  }, 100);
});
addEventListener("resize", arrange);

const isBusy = () => flow.scene === "play" || flow.scene === "opening";
document.addEventListener("visibilitychange", () => document.hidden && isBusy() && flow.pause());
for (const type of ["blur", "pagehide"]) addEventListener(type, () => isBusy() && flow.pause());
screen.orientation?.addEventListener("change", () => isBusy() && flow.pause());

/** Whether a finger or a button is down, also when the blade is blunt. */
let isDown = false;
/** Where a press began, to tell a tap from a swipe. */
let pressed: { id: number; x: number; y: number; time: number; scene: Scene } | null = null;
addEventListener("pointerdown", ({ pointerId: id, clientX: x, clientY: y, timeStamp: time }) => {
  sound.unlock();
  pressed = { id, x, y, time, scene: flow.scene };
  isDown = true;
}, { capture: true });
for (const type of ["pointerup", "pointercancel"]) addEventListener(type, () => (isDown = false), { capture: true });
addEventListener("pointerup", ({ pointerId: id, clientX: x, clientY: y, timeStamp: time, target }) => {
  if (pressed?.id !== id || target !== canvas || time - pressed.time > TAP.time || Math.hypot(x - pressed.x, y - pressed.y) > TAP.way) return;
  const at: Spot = { x: ((2 * x) / innerWidth - 1) * arena.half.x, y: (1 - (2 * y) / innerHeight) * arena.half.y };
  if (ui.isPause(x, y)) flow.pause();
  // Who taps sees how it is done.
  else if (flow.scene === "lobby") pressed.scene === "lobby" && strokeThrough(lobby.nearest(at));
  else if (flow.scene === "play" && pressed.scene === "play") tap(at);
});
keepStill(canvas);

const isDriven = new URLSearchParams(location.search).has("driven");
let last = performance.now();
/** How many frames in a row went wrong. The game gets over one, but not over a second of them. */
let wrong = 0;
const TOO_WRONG = 60;
/** A phone that lies on the table with the title on it stays cool: milliseconds without a touch until that is drawn 30 times a second, and not at all. */
const RESTS = { slow: 8000, stop: 120_000 } as const, SLOWLY = 30;
let touched = performance.now(), asleep = false;
for (const type of ["pointerdown", "pointermove", "keydown", "resize"]) addEventListener(type, () => (touched = performance.now()), { capture: true, passive: true });
document.addEventListener("visibilitychange", () => (touched = performance.now()));

function frame(now: number): void {
  if (wrong === TOO_WRONG) return ui.giveUp();
  requestAnimationFrame(frame);
  const alone = flow.scene === "lobby" && flow.halted === "no" ? now - touched : 0, isSlow = alone > RESTS.slow;
  if (alone > RESTS.stop !== asleep) ui.halt((asleep = !asleep), false);
  if (asleep || (isSlow && now - last < SLOWLY)) return;
  const gap = Math.max(0, (now - last) / 1000), real = Math.min(LONGEST, gap);
  if (flow.scene === "lobby") page.stage.change();
  last = now;
  wrong++;
  const world = flow.step(real, isDown);
  // Pictures that come late on purpose are no reason to make them simpler.
  if (world > 0) advance(world, isSlow ? 1 / 60 : gap);
  ui.frame(real, world);
  wrong = 0;
}

setLevels(settings);
page.show.still = settings.calm;
arrange();
await next("arena");
await page.started;
// If the GPU is lost already, the loading screen stays until it is back.
while (!page.stage.isAlive) await new Promise((done) => setTimeout(done, 50));
await Promise.race([page.ready, new Promise((done) => setTimeout(done, PATIENCE))]);
await next("first");
if (!isDriven) {
  gather(true);
  arm(true);
  // The first pictures take longest, and nobody has to see that.
  for (let i = 0; i < 2; i++) advance(1 / 60);
  photo.take();
  last = performance.now();
  requestAnimationFrame(frame);
}
performance.mark("ready");
openUp();
if (import.meta.env.PROD) void keepFresh("./sw.js", () => flow.scene !== "lobby" || flow.halted !== "no").catch(() => {});

if (import.meta.env.DEV) Object.assign(window, { page, arena, rules, flow, ui, lobby, photo });
