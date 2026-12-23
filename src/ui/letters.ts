/**
 * Our own letters: round, all of one thick line, like jelly from a tube. Each is the middle of that line. A small letter
 * is from 30 to 100 high, digits begin at -14, tall letters at -22, and low ones end at 146.
 */
const ROUND = "A35 35 0 1 1 ";
const GLYPHS: Record<string, readonly [path: string, width: number]> = {
  a: [`M70 65${ROUND}0 65${ROUND}70 65M70 30V100`, 70],
  b: [`M0 -22V100M0 65${ROUND}70 65${ROUND}0 65`, 70],
  c: ["M60 40A35 35 0 1 0 60 90", 60],
  d: [`M70 -22V100M70 65${ROUND}0 65${ROUND}70 65`, 70],
  e: ["M2 66H70A35 35 0 1 0 60 90", 70],
  f: ["M44 -20C24 -26 14 -14 14 8V100M0 34H38", 42],
  g: [`M70 65${ROUND}0 65${ROUND}70 65M70 30V110C70 136 54 146 36 146C23 146 13 142 6 133`, 70],
  h: ["M0 -22V100M0 62C0 42 14 30 32 30S64 42 64 62V100", 64],
  i: ["M0 30V100M0 -10V-9", 0],
  j: ["M20 30V120C20 138 11 146 -2 146M20 -10V-9", 20],
  k: ["M0 -22V100M50 30L4 70M20 57L54 100", 52],
  l: ["M0 -22V80C0 94 6 100 18 100", 14],
  m: ["M0 30V100M0 58C0 40 12 30 27 30S54 40 54 58V100M54 58C54 40 66 30 81 30S108 40 108 58V100", 108],
  n: ["M0 30V100M0 62C0 42 14 30 32 30S64 42 64 62V100", 64],
  o: [`M70 65${ROUND}0 65${ROUND}70 65`, 70],
  p: [`M0 30V146M0 65${ROUND}70 65${ROUND}0 65`, 70],
  q: [`M70 30V146M70 65${ROUND}0 65${ROUND}70 65`, 70],
  r: ["M0 30V100M0 62C0 42 14 30 36 31", 36],
  s: ["M52 42C47 34 39 30 28 30C13 30 2 36 2 48C2 72 55 58 55 82C55 94 43 100 28 100C16 100 5 96 0 87", 55],
  t: ["M14 -6V76C14 92 22 100 40 99M0 30H36", 40],
  u: ["M0 30V68C0 88 14 100 32 100S64 88 64 68M64 30V100", 64],
  v: ["M0 30L32 100L64 30", 64],
  w: ["M0 30L24 100L48 36L72 100L96 30", 96],
  x: ["M0 30L56 100M56 30L0 100", 56],
  y: ["M0 30L33 96M66 30L28 120C20 139 12 146 0 146", 66],
  z: ["M0 30H54L0 100H56", 56],
  "0": ["M30 -14C52 -14 62 10 62 43S52 100 30 100S-2 76 -2 43S8 -14 30 -14Z", 60],
  "1": ["M10 8L36 -14V100", 60],
  "2": ["M2 14C4 -4 16 -14 32 -14C50 -14 60 -3 60 14C60 42 2 66 0 100H62", 60],
  "3": ["M4 2C10 -9 19 -14 31 -14C48 -14 58 -4 58 12C58 29 46 38 26 39C48 39 62 50 62 68C62 88 48 100 29 100C14 100 4 93 -2 82", 60],
  "4": ["M44 100V-14L-2 66H64", 60],
  "5": ["M56 -14H12L6 38C12 32 20 29 30 29C50 29 62 43 62 64C62 86 48 100 28 100C14 100 4 94 -2 84", 60],
  "6": ["M48 -14C20 -2 -2 28 -2 65C-2 86 12 100 30 100S62 86 62 66S48 33 30 33S-2 46 -2 65", 60],
  "7": ["M0 -14H60C40 20 26 60 22 100", 60],
  "8": ["M30 38C14 38 4 28 4 12S14 -14 30 -14S56 -4 56 12S46 38 30 38C12 38 -2 50 -2 69S12 100 30 100S62 88 62 69S48 38 30 38Z", 60],
  "9": ["M12 100C40 88 62 58 62 21C62 0 48 -14 30 -14S-2 0 -2 20S12 53 30 53S62 40 62 21", 60],
  "+": ["M28 36V92M0 64H56", 56],
  "×": ["M0 40L46 86M46 40L0 86", 46],
  "!": ["M0 -14V58M0 99V100", 0],
};

/** How thick the line is, and the gap between the middles of the lines of two letters. */
export const LINE = 27, GAP = 41;
const SPACE = 40;
/** From the highest to the lowest point of any letter, with the line. */
export const TOP = -22 - LINE / 2, BOTTOM = 146 + LINE / 2;

export interface Letter {
  readonly sign: string;
  readonly path: string;
  /** Of the middle of its first line, seen from that of the first letter. */
  readonly x: number;
  readonly width: number;
}

/** Puts a line of text. Signs that it does not know are left out. */
export function setLine(text: string): { readonly letters: readonly Letter[]; readonly width: number } {
  const letters: Letter[] = [];
  let x = 0;
  for (const sign of text.toLowerCase()) {
    const glyph = GLYPHS[sign];
    if (glyph) {
      letters.push({ sign, path: glyph[0], x, width: glyph[1] });
      x += glyph[1] + GAP;
    } else if (sign === " ") x += SPACE;
  }
  return { letters, width: Math.max(0, x - GAP) };
}
