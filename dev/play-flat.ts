/**
 * The rules without the jelly: circles on a canvas, to try waves and points by hand. `?mode=daily` or `?mode=first`
 * chooses a round, `?seed=7` its waves, `?phone` a narrow picture on a wide screen, and `?bot=good` lets a player made
 * of code play.
 */
import type { GameEvent, Spot, Toss } from "../src/game/contract";
import { createFlatArena, type Disc } from "../src/game/flat";
import { createPlayer, SKILLS, type SkillId } from "../src/game/players";
import { random } from "../src/game/random";
import { seedOfDay } from "../src/game/records";
import { createRules } from "../src/game/rules";
import { FLAVOURS, LIQUIDS } from "../src/render/flavours";

const HEIGHT = 5, STORE = "jelly-slice-flat";
const asked = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>("#picture")!, pen = canvas.getContext("2d")!;
const swatch = new Map([...FLAVOURS, ...LIQUIDS].map(({ id, swatch }) => [id, swatch]));

const arena = createFlatArena({ x: 1, y: HEIGHT });
const rules = createRules({ read: () => localStorage.getItem(STORE), write: (text) => localStorage.setItem(STORE, text) });
const bot = asked.get("bot") as SkillId | null;
let player = bot && createPlayer(SKILLS[bot], random(1));

let scale = 1, wide = 0, high = 0;
function fit(): void {
  const dense = Math.min(2, devicePixelRatio);
  high = innerHeight;
  wide = asked.has("phone") ? Math.min(innerWidth, high * 0.46) : innerWidth;
  canvas.style.width = `${wide}px`;
  canvas.style.height = `${high}px`;
  [canvas.width, canvas.height] = [wide * dense, high * dense];
  scale = high / (2 * HEIGHT);
  arena.half = { x: wide / (2 * scale), y: HEIGHT };
  pen.setTransform(dense, 0, 0, dense, 0, 0);
}
addEventListener("resize", fit);
fit();

const px = ({ x, y }: Spot): [number, number] => [wide / 2 + x * scale, high / 2 - y * scale];

let heard: readonly GameEvent[] = [], score = 0, best = 0, hearts = 3, charge = 0, heat = 0, over = 0, float = 0;
let shouts: { text: string; at: Spot; age: number; big: boolean }[] = [], trail: { at: Spot; age: number }[] = [], flash = 0;

function begin(): void {
  const mode = asked.get("mode") ?? (rules.records.rounds ? "main" : "first"), now = new Date();
  const day = seedOfDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
  rules.start(mode, mode === "daily" ? day : Number(asked.get("seed") ?? Math.floor(Math.random() * 1e9)), arena.half);
  [heard, over, hearts, shouts, float] = [[], 0, 3, [], 0];
  if (bot) player = createPlayer(SKILLS[bot], random(Date.now()));
}

const blade = (event: PointerEvent): Spot => {
  const { left, top } = canvas.getBoundingClientRect();
  return { x: (event.clientX - left - wide / 2) / scale, y: (high / 2 - event.clientY + top) / scale };
};
let holds: number | null = null;
canvas.addEventListener("pointerdown", (event) => {
  if (holds !== null) return;
  if (over > 0.7) begin();
  holds = event.pointerId;
  canvas.setPointerCapture(holds);
  arena.stroke("start", blade(event));
});
canvas.addEventListener("pointermove", (event) => {
  if (event.pointerId !== holds) return;
  for (const move of event.getCoalescedEvents?.() ?? [event]) arena.stroke("move", blade(move));
});
for (const kind of ["pointerup", "pointercancel"] as const) {
  canvas.addEventListener(kind, (event) => {
    if (event.pointerId !== holds) return;
    holds = null;
    arena.stroke("end", blade(event));
  });
}

function shout(text: string, at: Spot, big = false): void {
  shouts.push({ text, at, age: 0, big });
}

function show(event: GameEvent): void {
  if (event.kind === "score") {
    score = event.score;
    if (event.gain) shout(`+${event.gain}`, event.at);
    if (event.word) shout(event.word, { x: event.at.x, y: event.at.y + 0.6 }, true);
  } else if (event.kind === "combo") shout(`${event.count}`, { x: event.at.x, y: event.at.y - 0.5 }, true);
  else if (event.kind === "charge") charge = event.level;
  else if (event.kind === "heat") heat = event.level;
  else if (event.kind === "heart") hearts = event.left;
  else if (event.kind === "miss" || event.kind === "ouch") {
    flash = event.left < hearts || event.kind === "ouch" ? 1 : 0;
    hearts = event.left;
  } else if (event.kind === "rush") float = event.phase === "end" ? 0 : event.seconds;
  else if (event.kind === "round") {
    [score, best] = [event.score, event.best];
    if (event.phase === "over") over = 1e-3;
  }
}

const star = (points: number, inner: number, r: number, turn: number): void => {
  pen.beginPath();
  for (let i = 0; i < 2 * points; i++) {
    const a = turn + (i * Math.PI) / points, s = i % 2 ? inner * r : r;
    pen.lineTo(s * Math.sin(a), -s * Math.cos(a));
  }
  pen.closePath();
};

function colour({ mould, flavour }: Toss, r: number): string | CanvasGradient {
  if (mould !== "star") return swatch.get(flavour) ?? "#fff";
  const all = pen.createLinearGradient(-r, -r, r, r);
  ["#e6457f", "#f7c51e", "#56b62a", "#2f62dd", "#7c3fc4"].forEach((stop, i) => all.addColorStop(i / 4, stop));
  return all;
}

function draw(disc: Disc, time: number): void {
  const { toss, share } = disc, r = disc.r * scale;
  pen.save();
  pen.translate(...px(disc));
  if (toss.hazard) {
    star(11, 0.6, 1.15 * r, time * 0.8);
    pen.fillStyle = "#3a3540";
    pen.strokeStyle = "#ff5a2c";
    pen.lineWidth = 2;
    pen.fill();
    pen.stroke();
  } else {
    if (toss.mould === "star" && share === 1) star(5, 0.55, 1.25 * r, time);
    else {
      pen.beginPath();
      pen.arc(0, 0, r, 0, 2 * Math.PI);
    }
    pen.fillStyle = colour(toss, r);
    pen.globalAlpha = share < 1 ? 0.65 : 1;
    pen.fill();
    if (toss.liquid && share === 1) {
      pen.beginPath();
      pen.arc(0, 0, 0.5 * r, 0, 2 * Math.PI);
      pen.fillStyle = swatch.get(toss.liquid)!;
      pen.strokeStyle = "#fff8";
      pen.fill();
      pen.stroke();
    }
    if (share === 1 && ["bear", "bunny", "duck", "octopus", "heart"].includes(toss.mould)) {
      pen.fillStyle = "#fff";
      pen.font = `600 ${Math.max(10, 0.34 * r)}px system-ui`;
      pen.fillText(toss.mould, 0, 0.85 * r);
    }
  }
  pen.restore();
}

const round = (x: number, y: number, w: number, h: number, fill: string) => {
  pen.beginPath();
  pen.roundRect(x, y, w, h, h / 2);
  pen.fillStyle = fill;
  pen.fill();
};

function picture(dt: number, time: number): void {
  pen.fillStyle = arena.weightless ? "#1d1b4a" : "#14112b";
  pen.fillRect(0, 0, wide, high);
  if (flash > 0) {
    pen.fillStyle = `rgba(255, 60, 60, ${0.35 * flash})`;
    pen.fillRect(0, 0, wide, high);
    flash -= 3 * dt;
  }
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  for (const disc of arena.discs.filter(({ share }) => share < 1)) draw(disc, time);
  for (const disc of arena.discs.filter(({ share }) => share === 1)) draw(disc, time);

  trail = trail.filter((dot) => (dot.age += dt) < 0.12);
  pen.lineCap = "round";
  for (let i = 1; i < trail.length; i++) {
    pen.beginPath();
    pen.moveTo(...px(trail[i - 1]!.at));
    pen.lineTo(...px(trail[i]!.at));
    pen.strokeStyle = "#fff";
    pen.lineWidth = 7 * (1 - trail[i]!.age / 0.12);
    pen.stroke();
  }
  shouts = shouts.filter((shout) => (shout.age += dt) < (shout.big ? 1.1 : 0.7));
  for (const { text, at, age, big } of shouts) {
    const [x, y] = px(at);
    pen.globalAlpha = Math.min(1, 3 * ((big ? 1.1 : 0.7) - age));
    pen.fillStyle = big ? "#ffe58a" : "#fff";
    pen.font = `700 ${big ? 34 : 18}px system-ui`;
    pen.fillText(text, Math.max(70, Math.min(wide - 70, x)), y - 50 * age);
    pen.globalAlpha = 1;
  }

  pen.fillStyle = "#fff";
  pen.textAlign = "left";
  pen.font = "700 32px system-ui";
  pen.fillText(String(score), 18, 34);
  pen.font = "500 14px system-ui";
  pen.fillStyle = "#b9b4dd";
  pen.fillText(best ? `best ${best}` : "", 18, 60);
  pen.textAlign = "right";
  pen.font = "26px system-ui";
  for (let i = 0; i < 3; i++) {
    pen.fillStyle = i < hearts ? "#ff5d7d" : "#443f66";
    pen.fillText("♥", wide - 18 - 28 * i, 34);
  }
  const bar = Math.min(260, wide * 0.5), left = (wide - bar) / 2;
  round(left, high - 26, bar, 10, "#37325c");
  if (charge > 0.04) round(left, high - 26, bar * charge, 10, charge >= 1 ? "#ffe58a" : "#f0a010");
  if (float > 0) {
    float -= dt;
    round(wide / 2 - 24 * Math.max(0, float), 70, 48 * Math.max(0, float), 6, "#9fd0ff");
  }
  round(left, high - 12, Math.max(4, bar * heat), 4, "#e24d8b");
  if (!over) return;
  over += dt;
  pen.fillStyle = "#0d0b1ecc";
  pen.fillRect(0, high / 2 - 110, wide, 220);
  pen.textAlign = "center";
  pen.fillStyle = "#fff";
  pen.font = "700 56px system-ui";
  pen.fillText(String(score), wide / 2, high / 2 - 50);
  pen.font = "500 16px system-ui";
  const { line, sky, rushes, clean } = rules.tally;
  const lines = [rules.broken.includes("score") ? "Best yet" : `best ${best}`, `longest line ${line}   clean in a row ${clean}`, `weightless ${rushes} times, most cuts ${sky}`, "Swipe to go again"];
  lines.forEach((text, i) => pen.fillText(text, wide / 2, high / 2 + 4 + 25 * i));
}

let last = performance.now();
function frame(now: number): void {
  // A tab that was away goes on where it was.
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  if (over > 2 && bot) begin();
  const { commands, events } = rules.step(dt, heard);
  for (const command of commands) arena.do(command);
  if (player && !over) player.play(arena, dt);
  heard = arena.step(dt);
  for (const event of events) show(event);
  for (const event of heard) if (event.kind === "blade" || event.kind === "stroke") trail.push({ at: event.at, age: event.kind === "stroke" && event.phase === "start" ? 1 : 0 });
  picture(dt, now / 1000);
  requestAnimationFrame(frame);
}
begin();
requestAnimationFrame(frame);
