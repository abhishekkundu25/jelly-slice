import { add } from "./dom";
import type { Settings } from "./settings";

export interface PanelHooks {
  onChange(settings: Settings): void;
  onClose(): void;
  /** A button was pressed. */
  onPress(): void;
}

/** The pause and the settings, which are the same thing. */
export class Panel {
  readonly root: HTMLDialogElement;
  private readonly title: HTMLElement;
  private readonly done: HTMLButtonElement;

  constructor(parent: Element, private readonly settings: Settings, private readonly hooks: PanelHooks) {
    this.root = add(parent, "panel", "dialog");
    const form = add(this.root, "sheet");
    this.title = add(form, "", "h2");
    this.title.id = "panel-title";
    this.root.setAttribute("aria-labelledby", this.title.id);
    this.slider(form, "Music", "music");
    this.slider(form, "Effects", "effects");
    this.toggle(form, "Mute", "muted");
    this.toggle(form, "Less motion", "calm");
    // Only where there is something that shakes.
    if ("vibrate" in navigator && matchMedia("(pointer: coarse)").matches) this.toggle(form, "Vibration", "buzz");
    this.done = add(form, "done", "button");
    this.done.type = "button";
    this.done.onclick = () => this.root.close();
    this.root.onclose = () => {
      hooks.onPress();
      hooks.onClose();
    };
    // Beside the sheet closes it too. In braces, since a handler that returns false takes the click back from the switches.
    this.root.onclick = ({ target }) => {
      if (target === this.root) this.root.close();
    };
  }

  get isOpen(): boolean {
    return this.root.open;
  }

  open(isPause: boolean): void {
    if (this.root.open) return;
    this.title.textContent = isPause ? "Paused" : "Settings";
    this.done.textContent = isPause ? "Go on" : "Done";
    this.root.showModal();
    this.done.focus({ preventScroll: true });
  }

  close(): void {
    this.root.close();
  }

  private slider(form: Element, name: string, key: "music" | "effects"): void {
    const row = add(form, "row", "label"), input = document.createElement("input");
    add(row, "", "span", name);
    Object.assign(input, { type: "range", min: "0", max: "1", step: "0.05", value: String(this.settings[key]) });
    const paint = () => input.style.setProperty("--at", `${100 * Number(input.value)}%`);
    paint();
    input.oninput = () => {
      this.settings[key] = Number(input.value);
      paint();
      this.hooks.onChange(this.settings);
    };
    input.onchange = () => this.hooks.onPress();
    row.append(input);
  }

  private toggle(form: Element, name: string, key: "muted" | "calm" | "buzz"): void {
    const row = add(form, "row", "label"), input = document.createElement("input");
    add(row, "", "span", name);
    Object.assign(input, { type: "checkbox", checked: this.settings[key] });
    input.setAttribute("role", "switch");
    input.onchange = () => {
      this.settings[key] = input.checked;
      this.hooks.onChange(this.settings);
      this.hooks.onPress();
    };
    row.append(input);
  }
}
