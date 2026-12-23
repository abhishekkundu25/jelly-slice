/** Letters that look like jelly with light from behind: a dark rim, a glowing middle, a gloss on top. */
import { BOTTOM, LINE, setLine, TOP, type Letter } from "./letters";

/** From the rim to where the light comes through. */
export interface Tint {
  readonly rim: string;
  readonly top: string;
  readonly body: string;
  readonly glow: string;
}
export const TINTS = {
  berry: { rim: "#6d0a35", top: "#ff4f86", body: "#e3174f", glow: "#ff9a6e" },
  grape: { rim: "#2c1470", top: "#a383ff", body: "#6a35d8", glow: "#ff8fe0" },
} satisfies Record<string, Tint>;

const EDGE = 4;
/** A cut through the letters: a line, seen from the first letter, along which they have parted a little. */
export interface Slit {
  /** Height of the line at the first letter, and how much it falls per step to the right. */
  readonly at: number;
  readonly slope: number;
}
const PARTED = 3.5;

const STROKE = 'fill="none" stroke-linecap="round" stroke-linejoin="round"';

let made = 0;

function layers(path: string, tint: string): string {
  const line = (width: number, colour: string, more = "") => `<path d="${path}" stroke="${colour}" stroke-width="${width}" ${more}/>`;
  return [
    line(LINE + EDGE, `url(#${tint}r)`),
    line(LINE - 2, `url(#${tint}b)`),
    line(LINE * 0.5, `url(#${tint}g)`, `transform="translate(1.5 4)" filter="url(#${tint}f)"`),
    line(LINE, "#fff", `opacity="0.72" mask="url(#${tint}m)"`),
  ].join("");
}

function drawLetter({ path, x, width }: Letter, tint: Tint, slit: Slit | null): string {
  const id = `j${made++}`, left = -LINE, wide = width + 2 * LINE, high = BOTTOM - TOP + 2 * EDGE, top = TOP - EDGE;
  // A straight line has no area of its own.
  const area = `filterUnits="userSpaceOnUse" x="${left}" y="${top}" width="${wide}" height="${high}"`;
  const ramp = (name: string, stops: readonly (readonly [number, string, number?])[]) =>
    `<linearGradient id="${id}${name}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${TOP}" y2="110">${stops.map(([at, colour, alpha = 1]) => `<stop offset="${at}" stop-color="${colour}" stop-opacity="${alpha}"/>`).join("")}</linearGradient>`;
  const defs = `<defs>${ramp("r", [[0, tint.body], [1, tint.rim]])}${ramp("b", [[0, tint.top], [0.55, tint.body], [1, tint.body]])}${ramp("g", [[0.2, tint.glow, 0], [0.75, tint.glow, 0.75], [1, tint.glow, 1]])}
    <filter id="${id}f" ${area}><feGaussianBlur stdDeviation="3.4"/></filter><filter id="${id}s" ${area}><feGaussianBlur stdDeviation="0.7"/></filter>
    <mask id="${id}m" ${area.replace("filterUnits", "maskUnits")}><g filter="url(#${id}s)"><path d="${path}" stroke="#fff" stroke-width="${LINE - 10}"/><path d="${path}" stroke="#000" stroke-width="${LINE - 10}" transform="translate(2.6 4.2)"/></g></mask>`;
  let inside = `${defs}</defs><g>${layers(path, id)}</g>`;
  if (slit) {
    const y = (at: number) => slit.at + slit.slope * (x + at), [a, b] = [left, left + wide];
    const half = (name: string, far: number) => `<clipPath id="${id}${name}"><path d="M${a} ${y(a)}L${b} ${y(b)}V${far}H${a}Z"/></clipPath>`;
    const length = Math.hypot(1, slit.slope), [dx, dy] = [(-slit.slope / length) * PARTED, (1 / length) * PARTED];
    inside = `${defs}${half("u", top - 50)}${half("d", top + high + 50)}</defs>
      <g transform="translate(${-dx - 2} ${-dy})" clip-path="url(#${id}u)">${layers(path, id)}</g><g transform="translate(${dx + 2} ${dy})" clip-path="url(#${id}d)">${layers(path, id)}</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${wide} ${high}" x="${x + left}" y="${top}" width="${wide}" height="${high}" ${STROKE}>${inside}</svg>`;
}

/** `--s` of the page is how long a unit of the letters is. */
const scaled = (units: number): string => `calc(${units} * var(--s))`;

/** A line of jelly letters, each of which can move by itself. A small letter is 70 times `--s` high. */
export function jellyLine(text: string, tint: Tint, slit: Slit | null = null): HTMLElement {
  const { letters, width } = setLine(text), line = document.createElement("span");
  line.className = "jelly-line";
  Object.assign(line.style, { width: scaled(width + LINE), height: scaled(BOTTOM - TOP) });
  for (const letter of letters) {
    const place = document.createElement("span");
    place.innerHTML = drawLetter(letter, tint, slit);
    const svg = place.firstElementChild as SVGSVGElement, { x, width, height } = svg;
    svg.style.cssText = `width:${scaled(width.baseVal.value)};height:${scaled(height.baseVal.value)}`;
    place.style.left = scaled(x.baseVal.value + LINE / 2);
    line.append(place);
  }
  return line;
}

/** Of a digit in a strip: how wide its place is, how high, and how much of that is above 0. */
export const CELL = { width: 94, height: 156, above: 34 } as const;

/** The digits from 0 to 9 and 0 again, one below the other, as a picture for `background-image`. Plain ones have no tint. */
export function digitStrip(tint: Tint | null): string {
  const cells = [..."01234567890"].map((sign, i) => {
    const { letters: [letter] } = setLine(sign), left = (CELL.width - letter!.width) / 2;
    const inside = tint
      ? drawLetter({ ...letter!, x: 0 }, tint, null)
      : `<path d="${letter!.path}" stroke="#080516" stroke-opacity="0.35" stroke-width="${LINE + 12}" transform="translate(0 4)"/><path d="${letter!.path}" stroke="#fff" stroke-width="${LINE - 3}"/>`;
    return `<g transform="translate(${left} ${i * CELL.height + CELL.above})">${inside}</g>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CELL.width} ${11 * CELL.height}" ${STROKE}>${cells.join("")}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
