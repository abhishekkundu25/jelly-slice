import type { Marks, Pointer } from "../app/tool";

/** Milliseconds that a point of the trail and the flash of a cut take to fade. */
const TRAIL = 240, FLASH = 240;
/** Widest half of each, in pixels. */
const TRAIL_WIDTH = 4.5, FLASH_WIDTH = 5.5;
/** How far the flash shoots out of the jelly, as a share of the cut. */
const OVERSHOOT = 0.22;
/** The ring around a poke: milliseconds it shows, and its radius in pixels at both ends. */
const RIPPLE = 320, RIPPLE_FROM = 9, RIPPLE_TO = 40;
const SVG = "http://www.w3.org/2000/svg";

const spot = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** A curve near the points, from the middle of one side of their outline to the next. */
function smooth(points: readonly Pointer[]): string {
  let path = "";
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i]!, b = points[i + 1]!;
    path += `Q${spot(a.x, a.y)} ${spot((a.x + b.x) / 2, (a.y + b.y) / 2)}`;
  }
  const last = points.at(-1)!;
  return `${path}L${spot(last.x, last.y)}`;
}

/** A ribbon that is widest at the pointer and thins out towards older points. */
function ribbon(points: Marks["points"], now: number): string {
  if (points.length < 2) return "";
  const left: Pointer[] = [], right: Pointer[] = [];
  points.forEach((point, i) => {
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const half = TRAIL_WIDTH * Math.max(0, 1 - (now - point.time) / TRAIL) * Math.min(1, i / 3);
    const x = (-(b.y - a.y) / length) * half, y = ((b.x - a.x) / length) * half;
    left.push({ x: point.x + x, y: point.y + y });
    right.unshift({ x: point.x - x, y: point.y - y });
  });
  const tip = points.at(-1)!, before = points.at(-2)!;
  const length = Math.hypot(tip.x - before.x, tip.y - before.y) || 1, reach = 1.6 * TRAIL_WIDTH * Math.max(0, 1 - (now - tip.time) / TRAIL);
  const front = spot(tip.x + ((tip.x - before.x) / length) * reach, tip.y + ((tip.y - before.y) / length) * reach);
  return `M${spot(left[0]!.x, left[0]!.y)}${smooth(left)}L${front}L${spot(right[0]!.x, right[0]!.y)}${smooth(right)}Z`;
}

/** A thin spindle along the cut that shoots out at both ends and closes. */
function flash({ from, to, time }: Marks["cuts"][number], now: number): string {
  const age = Math.min(1, Math.max(0, (now - time) / FLASH));
  const half = FLASH_WIDTH * (1 - age) ** 1.5, reach = OVERSHOOT * (1 - (1 - age) ** 3);
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1;
  const x = (-dy / length) * half, y = (dx / length) * half;
  const mx = (from.x + to.x) / 2, my = (from.y + to.y) / 2;
  return `M${spot(from.x - dx * reach, from.y - dy * reach)}L${spot(mx + x, my + y)}L${spot(to.x + dx * reach, to.y + dy * reach)}L${spot(mx - x, my - y)}Z`;
}

/** A ring that runs outwards and thins out. */
function ripple({ x, y, time }: Marks["pokes"][number], now: number): string {
  const age = Math.min(1, Math.max(0, (now - time) / RIPPLE));
  if (age === 1) return "";
  const outer = RIPPLE_FROM + (RIPPLE_TO - RIPPLE_FROM) * (1 - (1 - age) ** 3), inner = outer - 3.2 * (1 - age);
  const circle = (r: number, turn: 0 | 1) => `M${spot(x - r, y)}A${r} ${r} 0 1 ${turn} ${spot(x + r, y)}A${r} ${r} 0 1 ${turn} ${spot(x - r, y)}Z`;
  return circle(outer, 1) + circle(inner, 0);
}

/** Draws what touches leave over the scene. Returns the function that shows how they look now. */
export function createTrail(parent: HTMLElement): (marks: Marks | undefined) => void {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "jl-trail");
  svg.setAttribute("aria-hidden", "true");
  const glow = svg.appendChild(document.createElementNS(SVG, "path"));
  const edge = svg.appendChild(document.createElementNS(SVG, "path"));
  svg.style.display = "none";
  parent.prepend(svg);
  let shown = false;
  return (marks) => {
    const now = performance.now();
    let path = "";
    if (marks) {
      let begin = 0;
      marks.points.forEach((point, i) => {
        if (i > 0 && point.first) path += ribbon(marks.points.slice(begin, (begin = i)), now);
      });
      path += ribbon(marks.points.slice(begin), now);
      for (const cut of marks.cuts) path += flash(cut, now);
      for (const poke of marks.pokes) path += ripple(poke, now);
    }
    if (shown !== (path !== "")) svg.style.display = (shown = path !== "") ? "" : "none";
    if (!shown) return;
    glow.setAttribute("d", path);
    edge.setAttribute("d", path);
  };
}
