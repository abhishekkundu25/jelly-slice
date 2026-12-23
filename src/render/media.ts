import * as THREE from "three";
import { SurfaceKind, type MouldId, type SurfaceMesh } from "../core/types";
import { BANDS, MEDIA, PATTERNS, type Pattern } from "./flavours";

type Rgb = readonly [number, number, number];
type Word = readonly [number, number, number, number];

/** Vectors per pattern in the block of medium.glsl. */
const WORDS = 24;

const vectors = (list: readonly Rgb[]) => list.map((v) => new THREE.Vector3(...v));

export const mediumUniforms = {
  uAbsorb: { value: vectors(MEDIA.map((m) => m.absorb)) },
  uScatter: { value: vectors(MEDIA.map((m) => m.scatter)) },
  uPattern: { value: Int32Array.from(MEDIA, ({ pattern }) => (pattern ? PATTERNS.indexOf(pattern) : -1)) },
};

/** The sum of the bands up to and with each one, as parts of a round. */
function sums(bands: Pattern["bands"], pick: "absorb" | "scatter"): Word[] {
  const sum = [0, 0, 0];
  return bands.map((band) => {
    band[pick].forEach((v, k) => (sum[k]! += v / BANDS));
    return [sum[0]!, sum[1]!, sum[2]!, 0];
  });
}

function wordsOf({ bands, rounds = [0, 0, 0], soft, spin = 0, swirl = 0, fruit }: Pattern): Word[] {
  if (bands.length !== BANDS) throw new Error(`A pattern needs ${BANDS} bands`);
  const { accent, stripes = 0, segments = 0, rays = 0, seeds } = fruit ?? {};
  const words: Word[] = [
    ...sums(bands, "absorb"), ...sums(bands, "scatter"),
    [...rounds, soft],
    [spin, swirl, fruit ? 1 : 0, stripes],
    [segments, rays, seeds?.cell ?? 1, seeds?.share ?? 0],
    [seeds?.length ?? 0, seeds?.width ?? 0, seeds?.from ?? 0, seeds?.to ?? 0],
    [...(seeds?.color ?? [0, 0, 0]), 0],
    [...(accent?.absorb ?? [0, 0, 0]), 0],
    [...(accent?.scatter ?? [0, 0, 0]), 0],
  ];
  while (words.length < WORDS) words.push([0, 0, 0, 0]);
  return words;
}

/** All patterns in one block. As matrices, because three.js sends lists of numbers again with every draw. */
export const patternBlock = new THREE.UniformsGroup().setName("Patterns");
const numbers = PATTERNS.flatMap(wordsOf).flat();
for (let i = 0; i < numbers.length; i += 16) patternBlock.add(new THREE.Uniform(new THREE.Matrix4().fromArray(numbers, i)));

/** Where the middle of a fruit is in a mould, how far away its rind is, and how much a unit of height adds to that distance. */
interface Frame {
  readonly at?: readonly [number, number];
  readonly radius: number;
  readonly taper?: number;
}

const FRAMES: Record<MouldId, Frame> = {
  wedge: { at: [0.5, -0.9], radius: 1.85 },
  wheel: { radius: 1.1 },
  pudding: { radius: 1.02, taper: 0.24 },
  cube: { radius: 0.9 },
  ring: { radius: 1.02, taper: 0.1 },
  heart: { radius: 0.98, taper: 0.1 },
  star: { radius: 1.05, taper: 0.1 },
  dome: { radius: 1.05, taper: 0.35 },
  bear: { radius: 0.72 },
  bunny: { radius: 0.62 },
  duck: { radius: 0.85 },
  octopus: { radius: 0.92 },
  burr: { radius: 1.05 },
  roll: { radius: 1 },
  cat: { radius: 0.95 },
  planet: { radius: 1.1 },
  avocado: { radius: 0.72 },
  egg: { radius: 0.68 },
  medusa: { radius: 0.76 },
  cake: { radius: 0.86 },
};

/** The space in which the patterns lie: that of the mould at rest, or for a fruit one in which its rind is at 1. */
export interface Grain {
  readonly middle: readonly [number, number, number];
  readonly scale: number;
  readonly taper: number;
}

const PLAIN: Grain = { middle: [0, 0, 0], scale: 1, taper: 0 };

export function grainOf(pattern: Pattern | undefined, mould: MouldId | undefined): Grain {
  if (!pattern?.fruit || !mould) return PLAIN;
  const { at: [x, z] = [0, 0], radius, taper = 0 } = FRAMES[mould];
  return { middle: [x, 0, z], scale: 1 / radius, taper };
}

/** Where the colour of each vertex is among the bands of its pattern. */
export function laidOut({ rest, kind }: Pick<SurfaceMesh, "rest" | "kind">, pattern: Pattern | undefined, mould: MouldId | undefined, grain: Grain): Float32Array {
  if (!pattern?.lay || !mould) return intoGrain(rest, grain);
  const out = new Float32Array(rest.length), place: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < rest.length; i += 3) {
    pattern.lay(rest[i]!, rest[i + 1]!, rest[i + 2]!, kind[i / 3] === SurfaceKind.Skin, mould, place);
    out[i] = place[0], out[i + 1] = place[1], out[i + 2] = place[2];
  }
  return out;
}

export function intoGrain(rest: Float32Array, { middle: [x, y, z], scale, taper }: Grain): Float32Array {
  if (scale === 1) return rest;
  const out = new Float32Array(rest.length);
  for (let i = 0; i < rest.length; i += 3) {
    const wide = scale * (1 + taper * rest[i + 1]!);
    out[i] = wide * (rest[i]! - x);
    out[i + 1] = scale * (rest[i + 1]! - y);
    out[i + 2] = wide * (rest[i + 2]! - z);
  }
  return out;
}
