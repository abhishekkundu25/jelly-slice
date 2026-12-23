/** Random numbers from a seed. Streams with different keys know nothing of each other. */
export interface Random {
  /** 0 to 1. */
  next(): number;
  between(low: number, high: number): number;
  chance(share: number): boolean;
  sign(): 1 | -1;
  pick<T>(list: readonly T[]): T;
  shuffle<T>(list: readonly T[]): T[];
}

export function random(...key: readonly number[]): Random {
  let state = 0x9e3779b9;
  const mix = (x: number) => {
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return x ^ (x >>> 15);
  };
  for (const part of key) state = mix(state ^ (part | 0)) + 0x6d2b79f5;
  const next = () => (mix((state = (state + 0x9e3779b9) | 0)) >>> 0) / 2 ** 32;
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  return {
    next,
    between: (low, high) => low + (high - low) * next(),
    chance: (share) => next() < share,
    sign: () => (next() < 0.5 ? -1 : 1),
    pick,
    shuffle(list) {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j]!, out[i]!];
      }
      return out;
    },
  };
}
