import type { MouldId } from "../core/types";
import { actionIcons, fillingIcon, gadgetIcons, mouldIcons, toolIcons } from "./icons";
import "./ui.css";

export type ToolId = "hand" | "poke" | "slice" | "hammer" | "spatula" | "time";
export type GadgetId = "hole" | "grinder" | "float";
/** `auto` watches the frame rate and picks one of the others. */
export type QualityChoice = "auto" | "high" | "medium" | "low";

export interface UiOptions {
  /** `paint` is a CSS background that shows more than the one colour of `swatch`. */
  flavours: readonly { id: string; name: string; swatch: string; paint?: string }[];
  /** What a jelly can hold, with solid jelly first. */
  fillings: readonly { id: string; name: string; swatch: string }[];
  moulds: readonly { id: MouldId; name: string }[];
  initial: {
    tool: ToolId;
    flavour: string;
    filling: string;
    mould: MouldId;
    firmness: number;
    wobble: number;
    slowMotion: boolean;
    muted: boolean;
    quality: QualityChoice;
  };
}

export interface UiHandlers {
  onTool(tool: ToolId): void;
  onFlavour(id: string): void;
  onFilling(id: string): void;
  onMould(id: MouldId): void;
  /** 0..1 */
  onFirmness(v: number): void;
  /** 0..1, higher wobbles longer */
  onWobble(v: number): void;
  onSlowMotion(on: boolean): void;
  onMuted(muted: boolean): void;
  onGadget(gadget: GadgetId, on: boolean): void;
  onQuality(quality: QualityChoice): void;
  /** a fresh jelly replaces everything */
  onReset(): void;
  /** drops one more jelly on top */
  onDrop(): void;
}

export interface Ui {
  setTool(tool: ToolId): void;
  setFlavour(id: string): void;
  /** one short line that teaches the current tool, fades once the user has done it */
  setHint(text: string | null): void;
  setPieces(count: number): void;
  /** How much time can be rewound, 0..1. Called every frame. */
  setPast(amount: number): void;
  dispose(): void;
}

const TOOLS: readonly { id: ToolId; name: string }[] = [
  { id: "hand", name: "Grab" },
  { id: "poke", name: "Poke" },
  { id: "slice", name: "Slice" },
  { id: "hammer", name: "Smash" },
  { id: "spatula", name: "Lift" },
  { id: "time", name: "Rewind" },
];

const GADGETS: readonly { id: GadgetId; name: string; keys: readonly string[] }[] = [
  { id: "hole", name: "Black hole", keys: ["7", "B"] },
  { id: "grinder", name: "Grinder", keys: ["G"] },
  { id: "float", name: "Zero gravity", keys: ["Z"] },
];

const QUALITIES: readonly { id: QualityChoice; name: string }[] = [
  { id: "auto", name: "Auto" },
  { id: "high", name: "High" },
  { id: "medium", name: "Medium" },
  { id: "low", name: "Low" },
];

/** The arc around the time stone moves in steps too small to see. */
const PAST_STEPS = 72;

type Panel = "jelly" | "settings";

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function drawing(svg: string): HTMLElement {
  const holder = element("span", { class: "jl-icon" });
  holder.innerHTML = svg;
  return holder;
}

interface Choice<T extends string> {
  id: T;
  name: string;
  face: HTMLElement;
  shortcut?: string;
}

function radioGroup<T extends string>(
  group: string,
  label: string,
  choices: readonly Choice<T>[],
  initial: T,
  onChoose: (id: T) => void,
) {
  const inputs = new Map<T, HTMLInputElement>();
  const node = element("div", { class: `jl-group jl-${group}`, role: "radiogroup", "aria-label": label });
  for (const { id, name, face, shortcut } of choices) {
    const input = element("input", { type: "radio", name: `jl-${group}`, value: id, "aria-label": name });
    if (shortcut) input.setAttribute("aria-keyshortcuts", shortcut);
    input.checked = id === initial;
    input.addEventListener("change", () => onChoose(id));
    inputs.set(id, input);
    node.append(element("label", { class: "jl-key", "data-tip": name }, input, face));
  }
  return { node, inputs };
}

function slider(label: string, value: number, onInput: (value: number) => void) {
  const input = element("input", { type: "range", min: "0", max: "100", value: String(Math.round(value * 100)) });
  const paint = () => input.style.setProperty("--fill", `${input.value}%`);
  paint();
  input.addEventListener("input", () => {
    paint();
    onInput(input.valueAsNumber / 100);
  });
  return element("label", { class: "jl-slider" }, element("span", {}, label), input);
}

export function createUi(root: HTMLElement, options: UiOptions, handlers: UiHandlers): Ui {
  const { initial } = options;
  const listeners = new AbortController();
  let slowMotion = initial.slowMotion;
  let muted = initial.muted;
  let hintTimer = 0;
  let pastStep = -1;

  const ui = element("div", { class: "jl" });

  const tools = radioGroup(
    "tools",
    "Tool",
    TOOLS.map(({ id, name }, i) => {
      const face = element("span", { class: "jl-face" }, drawing(toolIcons[id]), element("span", { class: "jl-name" }, name));
      return { id, name, face, shortcut: String(i + 1) };
    }),
    initial.tool,
    (tool) => {
      showTool(tool);
      handlers.onTool(tool);
    },
  );

  function showTool(tool: ToolId) {
    tools.inputs.get(tool)!.checked = true;
    tools.node.style.setProperty("--at", String(TOOLS.findIndex(({ id }) => id === tool)));
  }

  function button(name: string, svg: string, shortcut: string | null, onPress: () => void) {
    const node = element(
      "button",
      { type: "button", class: "jl-key", "aria-label": name, "data-tip": shortcut ? `${name} (${shortcut})` : name },
      drawing(svg),
    );
    if (shortcut) node.setAttribute("aria-keyshortcuts", shortcut);
    node.addEventListener("click", onPress);
    return node;
  }

  const jellyToggle = button("Shape and flavour", mouldIcons[initial.mould], null, () => togglePanel("jelly"));
  const settingsToggle = button("Settings", actionIcons.settings, null, () => togglePanel("settings"));
  const resetButton = button("New jelly", actionIcons.reset, "R", () => handlers.onReset());
  const dropButton = button("Drop another", actionIcons.drop, "D", () => handlers.onDrop());
  const slowButton = button("Slow motion", actionIcons.slow, "S", () => {
    slowMotion = !slowMotion;
    showToggles();
    handlers.onSlowMotion(slowMotion);
  });
  const muteButton = button("Mute", actionIcons.sound, "M", () => {
    muted = !muted;
    showToggles();
    handlers.onMuted(muted);
  });
  jellyToggle.classList.add("jl-jelly-toggle");

  function showToggles() {
    slowButton.setAttribute("aria-pressed", String(slowMotion));
    muteButton.setAttribute("aria-pressed", String(muted));
    muteButton.dataset.tip = muted ? "Unmute (M)" : "Mute (M)";
    muteButton.firstElementChild!.innerHTML = muted ? actionIcons.muted : actionIcons.sound;
  }

  const moulds = radioGroup(
    "moulds",
    "Shape",
    options.moulds.map(({ id, name }) => ({ id, name, face: drawing(mouldIcons[id]) })),
    initial.mould,
    (id) => {
      jellyToggle.firstElementChild!.innerHTML = mouldIcons[id];
      handlers.onMould(id);
    },
  );

  const showFlavour = (id: string) => {
    const swatch = options.flavours.find((flavour) => flavour.id === id)?.swatch;
    if (swatch) ui.style.setProperty("--flavour", swatch);
  };
  const flavours = radioGroup(
    "flavours",
    "Flavour",
    options.flavours.map(({ id, name, swatch, paint = swatch }) => ({
      id,
      name,
      face: element("span", { class: "jl-swatch", style: `--swatch: ${paint}` }),
    })),
    initial.flavour,
    (id) => {
      showFlavour(id);
      handlers.onFlavour(id);
    },
  );

  const fillings = radioGroup(
    "fillings",
    "Filling",
    options.fillings.map(({ id, name, swatch }) => {
      const face = drawing(fillingIcon);
      face.style.setProperty("--swatch", swatch);
      return { id, name: id === initial.filling ? name : `Filled with ${name.toLowerCase()}`, face };
    }),
    initial.filling,
    handlers.onFilling,
  );

  const gadgets = element("div", { class: "jl-tray jl-gadgets", role: "group", "aria-label": "Gadgets" });
  const gadgetButtons = GADGETS.map(({ id, name, keys }) => {
    const face = element(
      "span",
      { class: "jl-face" },
      element("span", { class: "jl-switch" }, drawing(gadgetIcons[id])),
      element("span", { class: "jl-name" }, name),
    );
    const node = element(
      "button",
      { type: "button", class: "jl-key", "aria-pressed": "false", "aria-keyshortcuts": keys.join(" ") },
      face,
    );
    node.addEventListener("click", () => {
      const on = node.getAttribute("aria-pressed") !== "true";
      node.setAttribute("aria-pressed", String(on));
      handlers.onGadget(id, on);
    });
    return node;
  });
  gadgets.append(...gadgetButtons);

  const quality = radioGroup(
    "quality",
    "Graphics",
    QUALITIES.map(({ id, name }) => ({ id, name, face: element("span", { class: "jl-name" }, name) })),
    initial.quality,
    handlers.onQuality,
  );

  const pieces = element("output", { class: "jl-pieces", hidden: "" });
  const bar = element(
    "div",
    { class: "jl-tray jl-bar", role: "group", "aria-label": "Jelly controls" },
    pieces, jellyToggle, settingsToggle, resetButton, dropButton, slowButton, muteButton,
  );
  const picker = element("div", { class: "jl-tray jl-panel jl-picker", id: "jl-picker" }, moulds.node, element("div", { class: "jl-insides" }, flavours.node, fillings.node));
  const settings = element(
    "div",
    { class: "jl-tray jl-panel jl-settings", id: "jl-settings", role: "group", "aria-label": "Settings" },
    slider("Firmness", initial.firmness, handlers.onFirmness),
    slider("Wobble", initial.wobble, handlers.onWobble),
    element("div", { class: "jl-row" }, element("span", { "aria-hidden": "true" }, "Graphics"), quality.node),
  );
  const hint = element("p", { class: "jl-hint", role: "status" });
  tools.node.classList.add("jl-tray");
  const past = tools.node.querySelector<SVGElement>(".jl-past")!;
  past.style.display = "none";
  jellyToggle.setAttribute("aria-controls", picker.id);
  settingsToggle.setAttribute("aria-controls", settings.id);

  function showPanel(panel: Panel | null) {
    picker.classList.toggle("is-open", panel === "jelly");
    settings.classList.toggle("is-open", panel === "settings");
    jellyToggle.setAttribute("aria-expanded", String(panel === "jelly"));
    settingsToggle.setAttribute("aria-expanded", String(panel === "settings"));
  }

  function togglePanel(panel: Panel) {
    const open = (panel === "jelly" ? picker : settings).classList.contains("is-open");
    showPanel(open ? null : panel);
  }

  const compact = matchMedia("(max-width: 719px), (max-height: 499px)");
  const shortcuts: Record<string, HTMLElement> = { r: resetButton, d: dropButton, s: slowButton, m: muteButton };
  TOOLS.forEach(({ id }, i) => (shortcuts[i + 1] = tools.inputs.get(id)!));
  GADGETS.forEach(({ keys }, i) => keys.forEach((key) => (shortcuts[key.toLowerCase()] = gadgetButtons[i]!)));

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (ui.contains(document.activeElement)) {
          if (settings.contains(document.activeElement)) settingsToggle.focus();
          else if (compact.matches && picker.contains(document.activeElement)) jellyToggle.focus();
        }
        showPanel(null);
        return;
      }
      const target = event.target as HTMLElement;
      if (target.isContentEditable || target.matches?.("textarea, select, input:not([type=radio], [type=range])")) return;
      const control = shortcuts[event.key.toLowerCase()];
      if (!control) return;
      control.click();
      const key = control.closest(".jl-key")!;
      key.classList.add("is-pressed");
      setTimeout(() => key.classList.remove("is-pressed"), 110);
    },
    { signal: listeners.signal },
  );
  window.addEventListener(
    "pointerdown",
    (event) => {
      if (compact.matches && !ui.contains(event.target as Node)) showPanel(null);
    },
    { signal: listeners.signal },
  );
  ui.addEventListener("contextmenu", (event) => event.preventDefault());

  showTool(initial.tool);
  showFlavour(initial.flavour);
  showToggles();
  showPanel(null);
  ui.append(tools.node, gadgets, hint, bar, picker, settings);
  root.append(ui);

  return {
    setTool: showTool,
    setFlavour(id) {
      flavours.inputs.get(id)!.checked = true;
      showFlavour(id);
    },
    setHint(text) {
      clearTimeout(hintTimer);
      if (text === hint.textContent && hint.classList.contains("is-shown")) return;
      hint.classList.remove("is-shown");
      if (!text) return;
      hintTimer = window.setTimeout(() => {
        hint.textContent = text;
        hint.classList.add("is-shown");
      }, 180);
    },
    setPieces(count) {
      pieces.hidden = count < 2;
      pieces.replaceChildren(element("b", {}, String(count)), element("span", {}, " pieces"));
    },
    setPast(amount) {
      const step = Math.round(Math.min(1, Math.max(0, amount)) * PAST_STEPS);
      if (step === pastStep) return;
      pastStep = step;
      past.style.display = step === 0 ? "none" : "";
      past.style.strokeDasharray = `${(100 * step) / PAST_STEPS} 100`;
    },
    dispose() {
      listeners.abort();
      clearTimeout(hintTimer);
      ui.remove();
    },
  };
}
