/**
 * What is where in the picture that is shown, for the numbers and words on the page, so that they keep out of the way.
 * The renderer writes it with every picture.
 */
export interface Seen {
  /** In metres of the plane of the blade, as it looks from the eye. */
  x: number;
  y: number;
  reach: number;
  isWhole: boolean;
  isHazard: boolean;
}

/** Only the first `count` are there now. The others are kept to be used again. */
export const sight: { count: number; readonly all: Seen[] } = { count: 0, all: [] };

export function see(x: number, y: number, reach: number, isWhole: boolean, isHazard: boolean): void {
  const one = sight.all[sight.count++];
  if (one) Object.assign(one, { x, y, reach, isWhole, isHazard });
  else sight.all.push({ x, y, reach, isWhole, isHazard });
}
