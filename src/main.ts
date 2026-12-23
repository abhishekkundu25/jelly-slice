import "./style.css";
import type { MouldId } from "./core/types";
import type { LiquidId } from "./game/contract";
import { openArena } from "./arena/page";

/** Until the rules are here, a dumb timer tosses jellies. */
const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus", "wedge", "wheel"];
const FLAVOURS = ["strawberry", "lime", "orange", "blueberry", "rainbow", "sunset"], LIQUIDS: readonly LiquidId[] = ["honey", "cherry", "raspberry"];
const EVERY = 1.3;

const page = openArena(document.querySelector<HTMLCanvasElement>("#scene")!, MOULDS), { arena } = page;
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
/** Somebody else has the clock, see docs/arena.md. */
const driven = new URLSearchParams(location.search).has("driven");
let last = performance.now(), wait = 0.5, next = 1;

function toss(): void {
  const { x, y } = arena.half, from = { x: (Math.random() - 0.5) * 1.4 * x, y: -y - 1.5 };
  const peak = { x: from.x * -0.3 + (Math.random() - 0.5) * x * 0.6, y: y * (0.2 + 0.5 * Math.random()) };
  arena.do({
    kind: "toss",
    toss: { id: next++, mould: pick(MOULDS), flavour: pick(FLAVOURS), liquid: Math.random() < 0.7 ? pick(LIQUIDS) : null, size: 0.7 + 0.4 * Math.random(), from, peak, spin: 0.2 + 0.5 * Math.random(), hazard: false, delay: 0 },
  });
}

function frame(now: number): void {
  requestAnimationFrame(frame);
  const real = Math.max(0, (now - last) / 1000);
  last = now;
  wait -= real;
  if (wait <= 0) {
    wait = EVERY;
    for (let i = 0; i < 1 + Math.floor(3 * Math.random()); i++) toss();
  }
  page.frame(real);
}
if (!driven) requestAnimationFrame(frame);
if (import.meta.env.DEV || driven) Object.assign(window, { page, arena });
