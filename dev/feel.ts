// ?sounds shows a button for every sound, ?pieces=7 fills the counter, ?hint=text sets the hint, ?past=0.6 the arc.
import { createAudio } from "../src/audio";
import { createUi, type ToolId, type UiHandlers } from "../src/ui";

const query = new URLSearchParams(location.search);
const audio = createAudio();
audio.setLoops();
const blob = document.querySelector<HTMLElement>("#blob")!;
const log = document.querySelector<HTMLElement>("#log")!;
const calls: string[] = [];

const flavours = [
  { id: "strawberry", name: "Strawberry", swatch: "#e0263f" },
  { id: "orange", name: "Orange", swatch: "#f07a13" },
  { id: "lemon", name: "Lemon", swatch: "#f2c61f" },
  { id: "lime", name: "Lime", swatch: "#5bb52b" },
  { id: "blueberry", name: "Blueberry", swatch: "#3c50c4" },
  { id: "grape", name: "Grape", swatch: "#7b2f9e" },
  { id: "cola", name: "Cola", swatch: "#5a2a17" },
];

const hints: Record<ToolId, string> = {
  hand: "Drag the jelly to stretch it",
  poke: "Press anywhere on the jelly",
  slice: "Draw a line across the jelly",
  hammer: "Hold, then let go to smash",
  spatula: "Slide under a piece and lift",
  time: "Hold to turn back time",
};

const record = (name: string) => (value?: unknown) => {
  calls.push(value === undefined ? name : `${name} ${value}`);
  log.textContent = calls.slice(-4).join("\n");
};
const handlers: UiHandlers = {
  onTool: (tool) => (record("tool")(tool), ui.setHint(hints[tool])),
  onFlavour: (id) => (record("flavour")(id), paint(id)),
  onFilling: record("filling"),
  onMould: record("mould"),
  onFirmness: record("firmness"),
  onWobble: record("wobble"),
  onSlowMotion: record("slow motion"),
  onMuted: (muted) => (record("muted")(muted), audio.setMuted(muted)),
  onGadget: (id, on) => record("gadget")(`${id} ${on}`),
  onQuality: record("quality"),
  onReset: record("reset"),
  onDrop: record("drop"),
};
const paint = (id: string) => (blob.style.background = flavours.find((f) => f.id === id)!.swatch);

const ui = createUi(document.querySelector("#ui")!, {
  flavours,
  fillings: [{ id: "none", name: "Solid", swatch: "none" }, { id: "honey", name: "Honey", swatch: "#f0a010" }],
  moulds: [
    { id: "pudding", name: "Pudding" }, { id: "cube", name: "Cube" }, { id: "ring", name: "Ring" },
    { id: "heart", name: "Heart" }, { id: "star", name: "Star" }, { id: "dome", name: "Dome" }, { id: "bear", name: "Bear" },
  ],
  initial: { tool: "hand", flavour: "strawberry", filling: "none", mould: "pudding", firmness: 0.4, wobble: 0.65, slowMotion: false, muted: false, quality: "auto" },
}, handlers);
paint("strawberry");
ui.setHint(query.get("hint") ?? hints.hand);
ui.setPieces(+(query.get("pieces") ?? 1));
ui.setPast(+(query.get("past") ?? 0));
Object.assign(window, { calls, ui });

addEventListener("pointerdown", () => audio.unlock());
blob.addEventListener("pointerdown", () => (record("blob")(), audio.poke(0.7, 0), ui.setHint(null)));

if (query.has("sounds")) {
  const layer = (set: (amount: number) => void) => () => {
    const started = performance.now();
    const frame = () => {
      const t = (performance.now() - started) / 2500;
      set(t < 1 ? Math.sin(Math.PI * t) : 0);
      if (t < 1) requestAnimationFrame(frame);
    };
    frame();
  };
  const sounds: Record<string, () => void> = {
    "impact soft": () => audio.impact(0.8, 1, 0),
    "impact medium": () => audio.impact(3, 1, 0),
    "impact hard": () => audio.impact(8, 1, 0),
    "impact crumb": () => audio.impact(3, 0.05, 0.6),
    "poke light": () => audio.poke(0.2, 0),
    "poke strong": () => audio.poke(1, 0),
    release: () => audio.release(0.7, 0),
    tear: () => audio.tear(0.7, 0),
    part: () => audio.part(0.6, 0),
    smash: () => audio.smash(1, 0),
    squish: layer((v) => audio.setSquish(v)),
    slice: layer((v) => audio.setSlice(v)),
    wobble: layer((v) => audio.wobble(v, 1)),
    rewind: layer((v) => audio.setRewind(Math.min(1, v * 2), 2.8 * v)),
    resume: () => audio.resume(),
    hole: layer((v) => audio.setHole(Math.min(1, v * 2), Math.max(0, 2 * v - 1))),
    gulp: () => audio.gulp(0.6, 0),
    grinder: layer((v) => audio.setGrinder(Math.min(1, v * 2), Math.max(0, 2 * v - 1))),
    plop: () => audio.plop(0),
    "gravity off": () => audio.gravity(true),
    "gravity back": () => audio.gravity(false),
  };
  const list = document.createElement("div");
  list.id = "sounds";
  for (const [name, play] of Object.entries(sounds)) {
    const button = document.createElement("button");
    button.textContent = name;
    button.onclick = play;
    list.append(button);
  }
  document.body.append(list);
}
