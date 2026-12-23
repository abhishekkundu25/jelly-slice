/** The bear in index.html that fills while the page loads. A page without it has nothing here. */
interface Loading {
  readonly root: HTMLElement;
  /** How full it is, 0 to 1. */
  full(): number;
  /** Lets it rise so far in so many milliseconds. If that is not called again by then, it goes on more and more slowly. */
  rise(goal: number, time: number): void;
  /** Stops waiting for files. */
  arrive(): void;
  /** Stops waiting for errors. */
  stop(): void;
}
declare global {
  interface Window {
    loading?: Loading;
  }
}

/** What the page does before anybody can play, in this order, and how many milliseconds that takes on a fast computer. */
const PARTS = { stage: 120, sound: 20, jelly: 60, picture: 35, pour: 45, first: 15 };
type Part = keyof typeof PARTS;
/** The last part fills only so much of what is left, because a full bear says that the game is ready. */
const ALMOST = 0.85;
/** Milliseconds in which the rest fills up, and in which the pictures fade, once the game can be played. */
const REST = 130, FADE = 120;

const names = Object.keys(PARTS) as Part[];
let current = -1;
let began = 0;

/** Lets the browser show what has changed. Without that, nothing moves while the page is busy. */
const breathe = (): Promise<void> =>
  new Promise((done) => {
    // A hidden tab has no frames.
    if (document.hidden) setTimeout(done);
    else requestAnimationFrame(() => setTimeout(done));
  });

/**
 * Call it before each part. The bear rises by the share that the part has in what is left to do. How fast the computer
 * is shows in the parts that are done, so a slow one has a slow bear, and not one that waits at the end of each part.
 */
export async function next(part: Part): Promise<void> {
  const { loading } = window;
  if (!loading) return;
  const now = performance.now();
  if (current < 0) {
    loading.arrive();
    began = now;
  }
  current = names.indexOf(part);
  const sum = (list: Part[]) => list.reduce((all, name) => all + PARTS[name], 0);
  const done = sum(names.slice(0, current)), pace = done > 0 ? (now - began) / done : 1;
  const from = loading.full(), share = PARTS[part] / sum(names.slice(current));
  loading.rise(from + ALMOST * (1 - from) * share, pace * PARTS[part]);
  await breathe();
}

/**
 * Call it when the game can be played and has drawn its first picture, which looks like the full bear. Fills it, and
 * takes the pictures away. Calls `done` at the end, or as soon as something is pressed, with whether that was so.
 */
export function openUp(done: (pressed: boolean) => void): void {
  const { loading } = window;
  if (!loading) return done(false);
  const { root } = loading;
  loading.stop();
  loading.rise(1, REST);
  const presses = ["pointerdown", "keydown"] as const;
  let playing = false;
  const play = (pressed: boolean) => {
    if (playing) return;
    playing = true;
    for (const type of presses) removeEventListener(type, press, true);
    done(pressed);
  };
  const fade = () => {
    clearTimeout(filling);
    root.animate({ opacity: [1, 0] }, { duration: FADE, fill: "forwards" });
    setTimeout(() => {
      root.remove();
      delete window.loading;
      play(false);
    }, FADE);
  };
  const filling = setTimeout(fade, REST);
  const press = () => {
    if (window.loading && loading.full() < 1) fade();
    play(true);
  };
  for (const type of presses) addEventListener(type, press, true);
}
