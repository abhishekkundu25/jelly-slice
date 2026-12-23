/** Everything on the page but the jelly. It only listens, and says when somebody presses something. */
import type { GameEvent, Spot } from "../game/contract";
import { capital, Card, wordsOf, type Result } from "./card";
import { add } from "./dom";
import { TIMES, type Mode } from "./flow";
import { Hud } from "./hud";
import { jellyLine, TINTS } from "./jelly";
import { isCalm, jellyAt, play, setCalm, spring } from "./motion";
import { Panel } from "./panel";
import { shapeOf, zoomOf, type Shape } from "./places";
import type { Settings } from "./settings";
import "./ui.css";

/** Change it here, in index.html and in public/manifest.webmanifest. */
const NAME = ["jelly", "slice"] as const;
/** The cut through the second word. */
const SLIT = { at: 84, slope: -0.11 };
/** Seconds after which a jelly that waits is pointed at: on the title, and after a round, where one knows. */
const POINTS_AFTER = { title: 0.9, card: 2.6 } as const;

export interface UiHooks {
  /** Pressed with a key or by a screen reader, which cannot swipe. */
  onStart(mode: Mode): void;
  onPause(): void;
  onResume(): void;
  onSettings(settings: Settings): void;
  onPress(): void;
  onRecord(): void;
}

/** What stands under the jelly of the day. */
export interface DayOffer {
  readonly name: string;
  readonly text: string;
}

export interface Ui {
  hear(events: readonly GameEvent[]): void;
  /** `real` seconds, and by how many the world went on. */
  frame(real: number, world: number): void;
  /** The jelly that starts a round can be cut. `name` if that is the title. `best` and `day` are what stands beside the jellies. */
  invite(name: boolean, best: string, day: DayOffer | null, steps: number): void;
  /** It was cut. */
  leave(): void;
  /** A small feat was done, a moment ago. */
  praise(feat: string): void;
  /** The last heart was lost there. */
  hold(at: Spot): void;
  /** Shows the end of a round. Returns in how many seconds its number stands still. */
  finish(result: Result, line: number): number;
  halt(on: boolean, panel: boolean): void;
  count(left: number | null): void;
  /** Whether somebody pressed the button for a pause, which lets swipes through. */
  isPause(x: number, y: number): boolean;
  /** Nothing goes on any more. Offers to load the page again. */
  giveUp(): void;
  /** Where the jellies wait, after the window has changed as well. */
  place(shape: Shape, start: Spot, day: Spot): void;
}

/** What was lost beyond the rim of the picture is shown so many pixels inside of it. */
const EDGE = 46;

/** Milliseconds for which a feat is named in play. */
const PRAISE = 2600;

const GEAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h7M17 7h3M4 17h3M13 17h7"/><circle cx="14" cy="7" r="2.6"/><circle cx="10" cy="17" r="2.6"/></svg>`;
const BARS = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 6v12M15.5 6v12"/></svg>`;

export function createUi(root: HTMLElement, settings: Settings, half: () => Spot, picture: HTMLElement, hooks: UiHooks): Ui {
  const hud = new Hud(root, half);

  const title = add(root, "title", "h1");
  title.setAttribute("aria-label", NAME.join(" "));
  NAME.forEach((word, i) => title.append(jellyLine(word, TINTS.berry, i ? SLIT : null)));
  const letters = [...title.querySelectorAll<HTMLElement>(".jelly-line > span")];
  letters.forEach((letter, i) => letter.style.setProperty("--i", String(i)));

  // All goes dark but the place where the last heart was lost.
  const spot = add(root, "spot", "div", `<i></i><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="47"/></svg>`);
  const card = new Card(root, picture, hooks.onRecord);

  const start = add(root, "invite", "button", `<span class="point"><i class="trail"></i><i class="tip"></i></span><span class="label"><b></b><span></span><span class="beads"></span></span>`);
  start.type = "button";
  start.onclick = () => hooks.onStart("main");
  const [label, record, beads] = [...start.querySelectorAll<HTMLElement>(".label > *")] as [HTMLElement, HTMLElement, HTMLElement];
  const today = add(root, "today", "button", "<b></b><span></span>");
  today.type = "button";
  today.onclick = () => hooks.onStart("daily");

  const feat = add(root, "praise feat");
  feat.setAttribute("aria-hidden", "true");

  const count = add(root, "count");
  count.setAttribute("aria-hidden", "true");
  const numbers = ["1", "2", "3"].map((sign) => {
    const number = add(count, "number");
    number.append(jellyLine(sign, TINTS.berry));
    return number;
  });

  const button = add(root, "button menu", "button", GEAR + BARS);
  button.type = "button";
  const says = add(root, "says", "p");
  says.setAttribute("role", "status");

  const show = (): void => {
    setCalm(settings.calm);
    document.documentElement.dataset.motion = settings.calm ? "less" : "full";
  };
  show();
  const panel = new Panel(root, settings, {
    onPress: hooks.onPress,
    onClose: hooks.onResume,
    onChange(changed) {
      show();
      hooks.onSettings(changed);
    },
  });

  let isPlaying = false, waits = Infinity;
  const name = (playing: boolean): void => {
    isPlaying = playing;
    root.classList.toggle("playing", playing);
    button.setAttribute("aria-label", playing ? "Pause" : "Settings");
    start.disabled = playing;
    start.classList.toggle("shown", !playing);
  };
  button.onclick = () => {
    hooks.onPress();
    hooks.onPause();
  };
  addEventListener("keydown", (event) => {
    if (panel.isOpen || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    const { key } = event;
    if (isPlaying ? ["Escape", "p", "P", " "].includes(key) : key === "Escape") button.click();
    else if (!isPlaying && (key === " " || key === "Enter") && document.activeElement !== button) hooks.onStart(document.activeElement === today ? "daily" : "main");
    else return;
    event.preventDefault();
  });
  hud.warmUp();

  return {
    hear: (events) => hud.hear(events),
    frame(real, world) {
      hud.frame(world);
      card.frame(world);
      waits -= real;
      if (waits > 0) return;
      waits = Infinity;
      start.classList.add("points");
    },
    invite(isTitle, best, day, steps) {
      name(false);
      title.classList.toggle("shown", isTitle);
      if (isTitle && !isCalm()) letters.forEach((letter, i) => play(letter, spring((p) => ({ transform: `translateY(${-60 * (1 - p)}%) scale(${p}, ${2 * p - p * p})` }), 1.4), { duration: 760, delay: 28 * i, fill: "backwards" }));
      root.classList.toggle("over", !isTitle);
      label.textContent = isTitle ? "Cut me" : "Again";
      record.textContent = best;
      start.setAttribute("aria-label", isTitle ? "Play" : "Play again");
      today.classList.toggle("shown", day !== null);
      today.disabled = day === null;
      today.firstElementChild!.textContent = day?.name ?? "";
      today.lastElementChild!.textContent = day?.text ?? "";
      // One bead for each feat, and an empty one for the next. How many there are in all is for finding out.
      beads.innerHTML = isTitle && steps ? `${"<i></i>".repeat(steps)}<i class="next"></i>` : "";
      waits = isTitle ? POINTS_AFTER.title : POINTS_AFTER.card;
    },
    leave() {
      waits = Infinity;
      start.classList.remove("points");
      today.classList.remove("shown");
      today.disabled = true;
      card.hide();
      hud.reset();
      name(true);
      root.classList.remove("over");
      if (!title.classList.contains("shown")) return;
      title.classList.remove("shown");
      // The letters come loose one by one and fall, as everything does now.
      letters.forEach((letter, i) => {
        const side = ((i * 7) % 5) - 2;
        const frames = Array.from({ length: 16 }, (_, k): Keyframe => {
          const t = k / 15;
          return { transform: isCalm() ? "none" : `translate(${side * 14 * t}px, ${-70 * t + 620 * t * t}px) rotate(${side * 28 * t}deg)`, opacity: isCalm() ? 1 - t : 1 - t ** 4 };
        });
        play(letter, frames, { duration: isCalm() ? 200 : 760, delay: ((i * 5) % 7) * 18, fill: "both" });
      });
    },
    praise(text) {
      feat.textContent = capital(text);
      const still = isCalm() ? "none" : "translateX(-24px)";
      play(feat, [{ opacity: 0, transform: still }, { opacity: 1, transform: "none", offset: 0.08, easing: "linear" }, { opacity: 1, transform: "none", offset: 0.85 }, { opacity: 0, transform: "none" }], { duration: PRAISE });
    },
    hold(at) {
      // Around the heart that breaks there, see Hud.lose.
      const { x, y } = half(), inside = (to: number, all: number) => Math.min(all - EDGE, Math.max(EDGE, to));
      const px = inside((innerWidth * (1 + at.x / x)) / 2, innerWidth), py = inside((innerHeight * (1 - at.y / y)) / 2, innerHeight);
      spot.style.transform = `translate(${px}px, ${py}px)`;
      const [dark, ring] = [...spot.children] as [HTMLElement, SVGElement], timing = { duration: 1000 * TIMES.hold + 200, easing: "ease-out" };
      play(dark, [{ opacity: 0, transform: "scale(1.8)" }, { opacity: 1, transform: "scale(1)", offset: 0.3 }, { opacity: 1, transform: "scale(0.94)", offset: 0.75 }, { opacity: 0, transform: "scale(0.94)" }].map((one) => (isCalm() ? { ...one, transform: "none" } : one)), timing);
      play(ring, isCalm() ? [{ opacity: 0.9 }, { opacity: 0.9, offset: 0.75 }, { opacity: 0 }] : [...spring((p) => ({ opacity: Math.min(0.95, p), transform: `scale(${2.6 - 1.6 * p})` }), 1.2).map((one, i, all) => ({ ...one, offset: (0.7 * i) / (all.length - 1) })), { opacity: 0, transform: "scale(1.15)" }], timing);
    },
    finish(result, line) {
      isPlaying = false;
      button.setAttribute("aria-label", "Settings");
      root.classList.add("over");
      root.classList.remove("playing");
      card.show(result, line);
      const { note, gold, told } = wordsOf(result, line);
      says.textContent = [result.day ? "Today's round" : "", `${result.tally.score} points`, note, gold, told].filter(Boolean).join(". ");
      return card.lasts;
    },
    halt(on, withPanel) {
      root.classList.toggle("halted", on);
      // What flies on the page stands still with the jelly.
      for (const one of root.getAnimations({ subtree: true })) {
        if (on && one.playState === "running") one.pause();
        else if (!on && one.playState === "paused") one.play();
      }
      if (on && withPanel) panel.open(isPlaying);
    },
    count(left) {
      numbers.forEach((number, i) => {
        if (i + 1 !== left) return void number.getAnimations().forEach((one) => one.cancel());
        const frames = Array.from({ length: 13 }, (_, k): Keyframe => {
          const t = k / 12, size = isCalm() ? 1 : 0.4 + 0.6 * jellyAt(Math.min(1, 1.4 * t), 1.4);
          return { transform: `scale(${size})`, opacity: Math.min(1, 8 * t) * (t < 0.75 ? 1 : 4 * (1 - t)) };
        });
        play(number, frames, { duration: 440 });
      });
    },
    isPause(x, y) {
      const box = button.getBoundingClientRect();
      return isPlaying && x > box.left && x < box.right && y > box.top && y < box.bottom;
    },
    giveUp() {
      const again = add(root, "sorry", "button", "<b>The jelly got stuck</b><span>Start again</span>");
      again.onclick = () => location.reload();
      again.focus();
    },
    place(shape, startAt, dayAt) {
      root.dataset.shape = shape;
      document.documentElement.style.setProperty("--k", String(zoomOf(innerWidth, innerHeight)));
      const { x, y } = half(), put = (node: HTMLElement, at: Spot) => (node.style.transform = `translate(${(innerWidth * (1 + at.x / x)) / 2}px, ${(innerHeight * (1 - at.y / y)) / 2}px)`);
      put(start, startAt);
      put(today, dayAt);
      hud.fit();
    },
  };
}

export { shapeOf };
