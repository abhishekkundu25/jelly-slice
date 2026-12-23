import { Vector3 } from "three";
import "./style.css";
import { Lab, vec3 } from "./app/lab";
import { createHand } from "./app/hand";
import { createMallet } from "./app/mallet";
import { createPoke } from "./app/poke";
import { createSpatula } from "./app/spatula";
import { createStone } from "./app/stone";
import { createSwipe } from "./app/swipe";
import { createFloat } from "./app/float";
import type { Gadget } from "./app/gadget";
import { Governor } from "./app/governor";
import { createGrinder } from "./app/grinder";
import { createHole } from "./app/hole";
import { next, openUp } from "./app/loading";
import type { Bench, Pointer, Tool } from "./app/tool";
import { View } from "./app/view";
import { createAudio } from "./audio";
import { FIRST } from "./core/first";
import { GRINDER } from "./core/grinder";
import type { MouldId } from "./core/types";
import { Thermostat } from "./liquid/thermostat";
import { createStage, FLAVOURS, LIQUIDS, type Flavour, type Quality } from "./render";
import { createTrail } from "./ui/trail";
import { createUi, type GadgetId, type QualityChoice, type ToolId } from "./ui";
import { openLine } from "./worker/partner";

const MOULDS: readonly { id: MouldId; name: string }[] = [
  { id: "wedge", name: "Fruit slice" },
  { id: "wheel", name: "Round slice" },
  { id: "pudding", name: "Pudding" },
  { id: "cube", name: "Cube" },
  { id: "ring", name: "Ring" },
  { id: "heart", name: "Heart" },
  { id: "star", name: "Star" },
  { id: "dome", name: "Dome" },
  { id: "bear", name: "Bear" },
  { id: "bunny", name: "Bunny" },
  { id: "duck", name: "Duck" },
  { id: "octopus", name: "Octopus" },
];
/** What a slice is made of when it is picked with a flavour that is no fruit. */
const SLICES: Partial<Record<MouldId, string>> = { wedge: "watermelon", wheel: "kiwi" };
const SLOW = 0.18;
const LONGEST_FRAME = 1 / 30;
const MOST_PIECES: Record<Quality, number> = { high: 36, medium: 28, low: 18 };
const QUALITY_KEY = "jelly-lab.quality";

/** The helper makes the first jelly while the page is busy with the parts that only it can do. */
const line = openLine();

await next("stage");
// The browser loads it only while the page is idle. That takes a few milliseconds, or more than it is worth.
await Promise.race([line?.awake, new Promise((done) => setTimeout(done, 30))]);
const canvas = document.querySelector<HTMLCanvasElement>("#scene")!;
const stage = createStage(canvas);
await next("sound");
const view = new View(stage.camera, canvas);
const audio = createAudio();
const lab = new Lab(stage, audio, view, line);
await next("jelly");
await lab.partner.waitForFirst();
lab.warmUp(FIRST.mould);
await next("picture");
stage.warmUp();
await next("pour");
lab.warmUpPour(FIRST.mould);
await next("first");
const thermostat = (lab.liquids.thermostat = new Thermostat(matchMedia("(pointer: coarse)").matches));
if (new URLSearchParams(location.search).has("liquid")) void import("./app/gauge").then(({ showGauge }) => showGauge(thermostat));
const bench: Bench = { lab, view, stage, audio };

const stone = createStone(bench);
const tools: Record<ToolId, Tool> = {
  hand: createHand(bench),
  poke: createPoke(bench),
  slice: createSwipe(bench),
  hammer: createMallet(bench),
  spatula: createSpatula(bench),
  time: stone,
};
const gadgets: Record<GadgetId, Gadget> = {
  hole: createHole(bench),
  grinder: createGrinder(bench),
  float: createFloat(bench),
};

const governor = new Governor();
const remembered = localStorage.getItem(QUALITY_KEY);
let quality: QualityChoice = remembered === "high" || remembered === "medium" || remembered === "low" ? remembered : "auto";
function applyQuality(): void {
  const chosen = quality === "auto" ? governor.quality : quality;
  stage.setQuality(chosen);
  lab.maxPieces = MOST_PIECES[chosen];
}

let toolId: ToolId = "hand";
let mould: MouldId = FIRST.mould;
let flavour: Flavour = FLAVOURS.find(({ id }) => id === FIRST.flavour)!;
let slowMotion = false;

const dampingFor = (wobble: number) => 0.7 * (1 - wobble) ** 1.5;
/** Stops short of 1, where piles of jelly still blow up now and then. */
const firmnessFor = (v: number) => Math.min(0.95, 0.1 + 0.9 * v);
const fillings = [{ id: "none", name: "Solid", swatch: "none" }, ...LIQUIDS];
const initial = { filling: "none", tool: toolId, flavour: flavour.id, mould, firmness: 0.35, wobble: 0.5, slowMotion, muted: false, quality };
lab.physics.material.firmness = firmnessFor(initial.firmness);
lab.physics.material.damping = dampingFor(initial.wobble);

const ui = createUi(document.querySelector<HTMLElement>("#ui")!, { flavours: FLAVOURS, fillings, moulds: MOULDS, initial }, {
  onTool(id) {
    tools[toolId].lift();
    stage.setStone(null);
    audio.setRewind(0, 0);
    toolId = id;
    showHint();
  },
  onFlavour(id) {
    flavour = FLAVOURS.find((f) => f.id === id)!;
    lab.recolour(flavour);
  },
  onFilling(id) {
    lab.fill(LIQUIDS.find((liquid) => liquid.id === id) ?? null);
    startOver();
  },
  onMould(id) {
    mould = id;
    const fruit = SLICES[id];
    if (fruit) {
      // A slice is a fruit unless somebody says otherwise, and shows best from above.
      if (!flavour.pattern?.fruit) ui.setFlavour((flavour = FLAVOURS.find((f) => f.id === fruit)!).id);
      view.tilt(0.72);
    }
    startOver();
  },
  onFirmness: (v) => void (lab.physics.material.firmness = firmnessFor(v)),
  onWobble: (v) => void (lab.physics.material.damping = dampingFor(v)),
  onSlowMotion: (on) => void (slowMotion = on),
  onMuted: (muted) => audio.setMuted(muted),
  onGadget(id, on) {
    gadgets[id].on = on;
    if (on && id !== "float") view.widen(id === "grinder" ? 10.5 : 8.8);
  },
  onQuality(choice) {
    quality = choice;
    localStorage.setItem(QUALITY_KEY, choice);
    applyQuality();
  },
  onReset: startOver,
  onDrop() {
    lab.drop(mould, flavour);
    view.widen(9.5);
  },
});

const trail = createTrail(document.querySelector<HTMLElement>("#ui")!);

function startOver(): void {
  tools[toolId].lift();
  lab.reset(mould, flavour);
}

function showHint(): void {
  const tool = tools[toolId];
  ui.setHint(tool.learned ? null : tool.hint);
}

/** Pointers on the canvas. One works the tool or orbits; two orbit and zoom. */
const pointers = new Map<number, Pointer>();
let hover: Pointer | null = null;
let working: number | null = null;
/** What the working pointer holds: the tool in use or a gadget that is being moved. */
let handle: Pick<Tool, "press" | "drag" | "lift"> | null = null;

function spread(): { x: number; y: number; gap: number } {
  const [a, b] = [...pointers.values()] as [Pointer, Pointer];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.hypot(a.x - b.x, a.y - b.y) };
}

for (const type of ["pointerdown", "pointerup", "keydown"]) addEventListener(type, () => audio.unlock(), { capture: true });

canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  const at = { x: event.clientX, y: event.clientY };
  pointers.set(event.pointerId, at);
  if (pointers.size === 2 && working !== null) {
    handle?.lift();
    working = null;
  } else if (pointers.size === 1 && event.button === 0) {
    hover = { ...at };
    handle = [...Object.values(gadgets), tools[toolId]].find((one) => one.press(at)) ?? null;
    if (handle) working = event.pointerId;
  }
});

canvas.addEventListener("pointermove", (event) => {
  const known = pointers.get(event.pointerId);
  if (!known) {
    hover = event.pointerType === "mouse" || event.pointerType === "pen" ? { x: event.clientX, y: event.clientY } : null;
    return;
  }
  if (working === event.pointerId) {
    // Safari has them only since 2024, and no browser has them on a page without https.
    const steps = event.getCoalescedEvents?.() ?? [];
    for (const step of steps.length ? steps : [event]) {
      known.x = step.clientX;
      known.y = step.clientY;
      handle?.drag(known);
    }
    hover = { ...known };
    return;
  }
  const before = pointers.size === 2 ? spread() : null;
  const dx = event.clientX - known.x, dy = event.clientY - known.y;
  known.x = event.clientX;
  known.y = event.clientY;
  if (before) {
    const after = spread();
    view.orbit(after.x - before.x, after.y - before.y);
    if (after.gap > 0) view.zoom(before.gap / after.gap);
  } else {
    view.orbit(dx, dy);
    hover = null;
  }
});

function release(event: PointerEvent): void {
  pointers.delete(event.pointerId);
  if (working === event.pointerId) {
    handle?.lift();
    working = null;
  }
  hover = event.type === "pointerup" && event.pointerType === "mouse" ? { x: event.clientX, y: event.clientY } : null;
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", () => {
  if (pointers.size === 0) hover = null;
});
canvas.addEventListener("contextmenu", (event) => event.preventDefault());
canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  view.zoom(Math.exp(event.deltaY * 0.0012));
}, { passive: false });

const fit = () => stage.resize(innerWidth, innerHeight, devicePixelRatio);
applyQuality();
addEventListener("resize", fit);
fit();

/** Keeps the jelly in the picture, and the grinder too while it stands there. */
function follow(dt: number): void {
  if (!gadgets.grinder.on) return view.follow(lab.middle, dt);
  const middle = lab.middle.clampLength(0, 2.5).lerp(new Vector3(...GRINDER.place), 0.6);
  view.follow(middle, dt, 1.15);
}

let last = performance.now();
let pieceCount = 0;
/** Nothing moves as long as the loading screen shows how the jelly stands. */
let opening: "not yet" | "now" | null = "not yet";
function frame(now: number): void {
  requestAnimationFrame(frame);
  if (quality === "auto" && governor.watch((now - last) / 1000, thermostat.isOver)) applyQuality();
  const real = Math.min(LONGEST_FRAME, Math.max(0, (now - last) / 1000));
  last = now;
  const dt = opening ? 0 : real * (slowMotion ? SLOW : 1);
  if (pointers.size === 0 && !opening) follow(real);
  view.update(real);
  const tool = tools[toolId];
  lab.begin();
  tool.update(dt, hover);
  const machines = Object.values(gadgets);
  for (const gadget of machines) gadget.update(lab.rewinding ? 0 : dt, real);
  lab.physics.tools = [...tool.colliders, ...machines.flatMap((gadget) => gadget.colliders)];
  lab.step(dt, toolId === "hand");
  tool.expect?.();
  for (const gadget of machines) gadget.expect?.();
  lab.prepare();
  stage.setTool(tool.visual);
  if (toolId === "time") stone.show(stage);
  for (const gadget of machines) gadget.show(stage);
  audio.setSquish(tool.squish);
  audio.setSlice(tool.slice);
  audio.wobble(lab.energy, 0.6);
  if (tool.learned) ui.setHint(null);
  ui.setPast(lab.past);
  if (pieceCount !== lab.pieces.size) ui.setPieces((pieceCount = lab.pieces.size));
  trail(tool.marks);
  canvas.style.cursor = tool.cursor ?? (tool.visual.type === "none" && toolId !== "time" ? (working === null ? "grab" : "grabbing") : "none");
  stage.render(dt);
  if (opening !== "not yet") return;
  opening = "now";
  openUp((pressed) => {
    opening = null;
    // The jelly hops and lands with a wobble, unless somebody has got hold of it.
    if (pressed || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const id of lab.pieces.keys()) lab.push(id, new Vector3(0.5, 14, 0));
  });
}

// It stands where the loading screen shows it, see dev/loading.ts.
lab.reset(mould, flavour, 0.01);
showHint();
requestAnimationFrame(frame);

if (import.meta.env.DEV) {
  const project = (x: number, y: number, z: number) => new Vector3(x, y, z).project(stage.camera);
  Object.assign(window, { lab, view, vec3, gadgets, stage, project });
}
