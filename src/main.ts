import "./style.css";
import type { MouldId } from "./core/types";
import type { GameEvent } from "./game/contract";
import { openArena } from "./arena/page";
import { createRules } from "./game/rules";
import { createSound } from "./sound";

const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel", "burr"];
const KEY = "jelly-slice.records";
/** The words for great moments stay so many milliseconds. */
const STAYS = 900;

const page = openArena(document.querySelector<HTMLCanvasElement>("#scene")!, MOULDS), { arena } = page;
const rules = createRules({ read: () => localStorage.getItem(KEY), write: (text) => localStorage.setItem(KEY, text) });
const sound = createSound();

// Plain numbers until the page has its own look.
const ui = document.querySelector<HTMLElement>("#ui")!;
const make = (name: string, text = ""): HTMLElement => {
  const element = document.createElement("div");
  element.className = name;
  element.textContent = text;
  ui.append(element);
  return element;
};
const score = make("score", "0"), hearts = make("hearts", "♥♥♥"), meter = make("meter"), title = make("title", "Swipe to cut\nTap to start");
const bar = document.createElement("i");
meter.append(bar);

function say(text: string, { x, y }: { x: number; y: number }): void {
  const word = make("word", text);
  word.style.left = `${50 + (50 * x) / arena.half.x}%`;
  word.style.top = `${50 - (50 * y) / arena.half.y}%`;
  setTimeout(() => word.remove(), STAYS);
}

function show(events: readonly GameEvent[]): void {
  for (const event of events) {
    if (event.kind === "score") {
      score.textContent = String(event.score);
      if (event.word) say(event.word, event.at);
    } else if (event.kind === "combo" && event.count > 1) say(`× ${event.count}`, event.at);
    else if (event.kind === "charge") bar.style.width = `${100 * event.level}%`;
    else if (event.kind === "miss" || event.kind === "ouch" || event.kind === "heart") hearts.textContent = "♥".repeat(event.left);
    else if (event.kind === "rush") ui.classList.toggle("rush", event.phase !== "end");
    else if (event.kind === "round" && event.phase === "start") {
      title.textContent = "";
      hearts.textContent = "♥♥♥";
      score.textContent = "0";
    } else if (event.kind === "round" && event.phase === "over") {
      title.textContent = `${event.score}\nBest ${event.best}\nTap for one more`;
      playing = false;
      restAt = performance.now();
    }
  }
}

let playing = false, restAt = -Infinity;
addEventListener("pointerdown", () => {
  sound.unlock();
  if (playing || performance.now() - restAt < 500) return;
  playing = true;
  rules.start(rules.records.rounds === 0 ? "first" : "main", Math.floor(Math.random() * 1e9), arena.half);
}, { capture: true });

const isDriven = new URLSearchParams(location.search).has("driven");
let last = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  const real = Math.max(0, (now - last) / 1000);
  last = now;
  if (isDriven) return;
  const happened = page.frame(real), answer = rules.step(real, happened);
  for (const command of answer.commands) arena.do(command);
  const all = [...happened, ...answer.events];
  sound.hear(all, real);
  page.show.hear(answer.events, 0);
  show(all);
}
requestAnimationFrame(frame);

if (import.meta.env.DEV) Object.assign(window, { page, arena, rules });
