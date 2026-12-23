import type { Pool } from "./pool.ts";

/** Lets the creep strain of the cells catch up at once, using the current gradients. */
export function relax({ gradient: f, creep }: Pool, start: number, end: number): void {
  for (let cell = start; cell < end; cell++) {
    const g = cell * 9;
    const dot = (a: number, b: number) => f[g + a] * f[g + b] + f[g + 3 + a] * f[g + 3 + b] + f[g + 6 + a] * f[g + 6 + b];
    creep.set([(dot(0, 0) - 1) / 2, (dot(1, 1) - 1) / 2, (dot(2, 2) - 1) / 2, dot(0, 1) / 2, dot(0, 2) / 2, dot(1, 2) / 2], cell * 6);
  }
}
