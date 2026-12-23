/** Shapes that are drawn more than once, in a box of 100 by 100. */

/** A star with round corners. `soft` is how much of each corner goes. */
function starPath(outer: number, inner: number, soft: number): string {
  const corners = Array.from({ length: 10 }, (_, i) => {
    const angle = (Math.PI * i) / 5 - Math.PI / 2, far = i % 2 ? inner : outer;
    return [50 + far * Math.cos(angle), 53 + far * Math.sin(angle)] as const;
  });
  const point = (a: number, b: number, t: number) => [0, 1].map((k) => (corners[a % 10]![k]! * (1 - t) + corners[b % 10]![k]! * t).toFixed(1)).join(" ");
  return corners.map((corner, i) => `${i ? "L" : "M"}${point(i, i + 9, soft / 2)}Q${corner.map((at) => at.toFixed(1)).join(" ")} ${point(i, i + 1, soft / 2)}`).join("") + "Z";
}

export const STAR = starPath(51, 27, 0.62);
export const HEART = "M50 90C24 70 7 53 7 32C7 17 18 8 30 8C39 8 46 13 50 21C54 13 61 8 70 8C82 8 93 17 93 32C93 53 76 70 50 90Z";
/** Along which a lost heart breaks. */
export const CRACK = "L50 22L40 40L58 56L48 74L50 100";
