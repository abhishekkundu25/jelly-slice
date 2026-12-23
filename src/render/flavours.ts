import { bell, face, globe, rolled, shells, stoned, tiered, windmill, type Lay } from "./lays";

type Rgb = readonly [number, number, number];

/** What light meets inside. */
interface Dye {
  /** Absorption per world unit of path, linear rgb. */
  readonly absorb: Rgb;
  /** Scattering per world unit of path, linear rgb. */
  readonly scatter: Rgb;
}

/** How the colours of a jelly with several of them lie in it. */
export interface Pattern {
  /** The colours of one round, which then repeats. */
  readonly bands: readonly Dye[];
  /** Rounds per unit along each axis of the mould. */
  readonly rounds?: Rgb;
  /** `spin` adds so many rounds on the way around the middle, a whole number. `swirl` bends flat bands into marble. */
  readonly spin?: number;
  readonly swirl?: number;
  /** Width over which neighbours blend, as a part of a round. */
  readonly soft: number;
  /** Makes the bands rings around the vertical, from the middle to the rind. The outer ones are thinner. */
  readonly fruit?: Fruit;
  /** Where the bands are, if they are not flat. Such a jelly cannot hold liquid. */
  readonly lay?: Lay;
}

/** What a fruit has besides its rings. Lengths are parts of its radius. */
interface Fruit {
  /** Colour of stripes, rays and the skins between segments. */
  readonly accent?: Dye;
  /** So many around the rind. */
  readonly stripes?: number;
  readonly segments?: number;
  readonly rays?: number;
  readonly seeds?: {
    /** Linear rgb. */
    readonly color: Rgb;
    /** Half of it, and at most 0.3 cells. */
    readonly length: number;
    readonly width: number;
    /** Each cube of this edge holds a seed with the chance `share`, between two distances from the middle. */
    readonly cell: number;
    readonly share: number;
    readonly from: number;
    readonly to: number;
  };
}

export interface Flavour extends Dye {
  readonly id: string;
  readonly name: string;
  /** CSS colour */
  readonly swatch: string;
  /** CSS background, where one colour does not tell it all. */
  readonly paint?: string;
  /** Blur of what is seen through one unit of jelly, in mip levels. */
  readonly haze: number;
  /** Chance that a bubble cell holds an air bubble. */
  readonly bubbles: number;
  /** Forward scattering, 0 to 1. */
  readonly anisotropy: number;
  readonly pattern?: Pattern;
  /** The flavour of its drops and crumbs, which are too small for rings and seeds. */
  readonly juice?: string;
}

/** Bands in each round. Patterns with fewer colours say each more than once. The same number is in shaders/medium.glsl. */
export const BANDS = 8;

const RED: Dye = { absorb: [0.3, 3.0, 2.6], scatter: [0.4, 0.05, 0.05] };
const ORANGE: Dye = { absorb: [0.1, 0.95, 3.4], scatter: [0.38, 0.15, 0.03] };
const YELLOW: Dye = { absorb: [0.08, 0.26, 3.2], scatter: [0.36, 0.3, 0.04] };
const GREEN: Dye = { absorb: [1.9, 0.2, 2.2], scatter: [0.06, 0.34, 0.08] };
const TEAL: Dye = { absorb: [2.8, 0.3, 0.55], scatter: [0.04, 0.3, 0.26] };
const BLUE: Dye = { absorb: [2.9, 1.2, 0.18], scatter: [0.04, 0.12, 0.42] };
const VIOLET: Dye = { absorb: [1.05, 2.7, 0.4], scatter: [0.16, 0.05, 0.36] };
const PINK: Dye = { absorb: [0.1, 1.9, 0.75], scatter: [0.42, 0.12, 0.26] };
const CREAM: Dye = { absorb: [0.08, 0.2, 0.42], scatter: [4.6, 4.4, 4.0] };
const BERRY: Dye = { absorb: [0.32, 3.3, 2.0], scatter: [0.4, 0.05, 0.12] };

/** Flesh is cloudier than jelly, or its rings would blur into each other. */
const MELON: Dye = { absorb: [0.12, 2.7, 1.9], scatter: [1.5, 0.22, 0.22] };
const PALE_MELON: Dye = { absorb: [0.1, 1.3, 0.9], scatter: [2.2, 0.9, 0.8] };
const MELON_PITH: Dye = { absorb: [0.35, 0.18, 0.6], scatter: [3.4, 3.8, 2.6] };
const MELON_RIND: Dye = { absorb: [7, 1.5, 9], scatter: [3, 8, 1.6] };
const MELON_STRIPE: Dye = { absorb: [26, 10, 22], scatter: [0.5, 3, 0.6] };
const ORANGE_FLESH: Dye = { absorb: [0.05, 1.2, 6], scatter: [2.4, 1.0, 0.08] };
const ORANGE_PITH: Dye = { absorb: [0.08, 0.22, 0.6], scatter: [4.4, 4.0, 3.0] };
const ORANGE_SKIN: Dye = { absorb: [0.4, 1.2, 4], scatter: [30, 26, 17] };
const ORANGE_RIND: Dye = { absorb: [0.1, 4, 18], scatter: [9, 3.6, 0.15] };
const KIWI_HEART: Dye = { absorb: [0.2, 0.16, 0.8], scatter: [3.4, 3.5, 2.2] };
const KIWI_FLESH: Dye = { absorb: [1.15, 0.22, 3.0], scatter: [0.75, 1.5, 0.12] };
const KIWI_EDGE: Dye = { absorb: [1.7, 0.35, 3.2], scatter: [0.4, 1.3, 0.1] };
const KIWI_SKIN: Dye = { absorb: [9, 17, 30], scatter: [9, 5.6, 2.4] };
const DRAGON_FLESH: Dye = { absorb: [0.12, 0.16, 0.14], scatter: [3.0, 2.9, 3.0] };
const DRAGON_EDGE: Dye = { absorb: [0.1, 1.6, 0.6], scatter: [2.6, 0.9, 1.9] };
const DRAGON_SKIN: Dye = { absorb: [0.4, 18, 5], scatter: [9, 0.3, 3.2] };

function mean(bands: readonly Dye[]): Dye {
  const of = (pick: (dye: Dye) => Rgb) => [0, 1, 2].map((k) => bands.reduce((sum, dye) => sum + pick(dye)[k]!, 0) / bands.length) as unknown as Rgb;
  return { absorb: of((dye) => dye.absorb), scatter: of((dye) => dye.scatter) };
}

function mixed(flavour: Omit<Flavour, "absorb" | "scatter" | "pattern">, pattern: Pattern): Flavour {
  return { ...flavour, ...mean(pattern.bands), pattern };
}

const SOLID: readonly Flavour[] = [
  { id: "strawberry", name: "Strawberry", swatch: "#d8162f", absorb: [0.4, 2.9, 2.15], scatter: [0.22, 0.05, 0.05], haze: 0.5, bubbles: 0.1, anisotropy: 0.55 },
  { id: "lime", name: "Lime", swatch: "#5fb81e", absorb: [0.74, 0.25, 2.4], scatter: [0.1, 0.17, 0.05], haze: 0.45, bubbles: 0.12, anisotropy: 0.55 },
  { id: "orange", name: "Orange", swatch: "#f57c0a", absorb: [0.09, 0.72, 3.4], scatter: [0.2, 0.09, 0.03], haze: 0.6, bubbles: 0.1, anisotropy: 0.5 },
  { id: "blueberry", name: "Blueberry", swatch: "#4b3ab8", absorb: [0.98, 1.9, 0.42], scatter: [0.07, 0.06, 0.18], haze: 0.5, bubbles: 0.1, anisotropy: 0.55 },
  { id: "lychee", name: "Lychee milk", swatch: "#f4ece2", absorb: [0.05, 0.24, 0.27], scatter: [4.2, 3.9, 4.0], haze: 3, bubbles: 0.03, anisotropy: 0.35 },
  { id: "cola", name: "Cola", swatch: "#5a230c", absorb: [0.55, 1.7, 3.8], scatter: [0.09, 0.05, 0.02], haze: 0.4, bubbles: 0.2, anisotropy: 0.6 },
  mixed(
    {
      id: "rainbow", name: "Rainbow", swatch: "#e8457a", haze: 0.4, bubbles: 0.06, anisotropy: 0.5,
      paint: "linear-gradient(#e6457f 0 14%, #7c3fc4 0 29%, #2f62dd 0 43%, #14a79c 0 57%, #56b62a 0 71%, #f7c51e 0 86%, #ef5a1c 0)",
    },
    { bands: [RED, ORANGE, YELLOW, GREEN, TEAL, BLUE, VIOLET, PINK], rounds: [0, 0.14, -0.43], soft: 0.012 },
  ),
  mixed(
    { id: "sunset", name: "Sunset", swatch: "#f0593a", haze: 0.4, bubbles: 0.08, anisotropy: 0.5, paint: "linear-gradient(#6a35b5, #e0397c 40%, #f58a1f 72%, #fbd02c)" },
    { bands: [YELLOW, ORANGE, RED, PINK, VIOLET, PINK, RED, ORANGE], rounds: [0.05, 0.5, 0], soft: 0.13 },
  ),
  mixed(
    {
      id: "pinwheel", name: "Pinwheel", swatch: "#1f9fd0", haze: 0.4, bubbles: 0.06, anisotropy: 0.5,
      paint: "conic-gradient(#e2342f 0 25%, #f8c81c 0 50%, #1f8fe0 0 75%, #5cbb2b 0)",
    },
    { bands: [RED, RED, YELLOW, YELLOW, BLUE, BLUE, GREEN, GREEN], rounds: [0, 0.55, 0], spin: 2, soft: 0.012 },
  ),
  mixed(
    {
      id: "marble", name: "Berries and cream", swatch: "#ea7f98", haze: 1, bubbles: 0.03, anisotropy: 0.45,
      paint: "repeating-linear-gradient(35deg, #d52447 0 5px, #fbeee6 7px 10px, #d52447 12px)",
    },
    { bands: [BERRY, BERRY, BERRY, CREAM, BERRY, BERRY, CREAM, CREAM], rounds: [0.35, 0.9, 0.2], swirl: 0.3, soft: 0.06 },
  ),
];

const fruit = (id: string, name: string, swatch: string, paint: string, juice: string, bands: readonly Dye[], rest: Fruit): Flavour =>
  mixed({ id, name, swatch, paint, juice, haze: 1.2, bubbles: 0, anisotropy: 0.4 }, { bands, soft: 0.02, fruit: rest });

const FRUITS: readonly Flavour[] = [
  fruit(
    "watermelon", "Watermelon", "#e8334a", "radial-gradient(#ee3d52 0 52%, #f4f3d4 56% 64%, #2f8f3a 68%)", "strawberry",
    [MELON, MELON, MELON, MELON, MELON, PALE_MELON, MELON_PITH, MELON_RIND],
    { accent: MELON_STRIPE, stripes: 26, seeds: { color: [0.02, 0.011, 0.007], length: 0.05, width: 0.025, cell: 0.17, share: 0.6, from: 0.24, to: 0.8 } },
  ),
  fruit(
    "clementine", "Orange slice", "#ff8a14", "repeating-conic-gradient(#fff2d6 0 6deg, #ff9420 8deg 58deg, #fff2d6 60deg)", "orange",
    [ORANGE_FLESH, ORANGE_FLESH, ORANGE_FLESH, ORANGE_FLESH, ORANGE_FLESH, ORANGE_FLESH, ORANGE_PITH, ORANGE_RIND],
    { accent: ORANGE_SKIN, segments: 10 },
  ),
  fruit(
    "kiwi", "Kiwi", "#86b81f", "radial-gradient(#f3f2cf 0 20%, #2a2a16 27% 30%, #8cc026 38% 62%, #7a5230 68%)", "lime",
    [KIWI_HEART, KIWI_FLESH, KIWI_FLESH, KIWI_FLESH, KIWI_FLESH, KIWI_FLESH, KIWI_EDGE, KIWI_SKIN],
    { accent: KIWI_HEART, rays: 34, seeds: { color: [0.012, 0.009, 0.012], length: 0.027, width: 0.013, cell: 0.09, share: 0.75, from: 0.38, to: 0.62 } },
  ),
  fruit(
    "dragon", "Dragon fruit", "#e5207c", "radial-gradient(circle at 35% 40%, #222 0 5%, #0000 7%), radial-gradient(circle at 62% 60%, #222 0 5%, #0000 7%), radial-gradient(#faf5f4 0 55%, #ea2482 62%)", "lychee",
    [DRAGON_FLESH, DRAGON_FLESH, DRAGON_FLESH, DRAGON_FLESH, DRAGON_FLESH, DRAGON_FLESH, DRAGON_EDGE, DRAGON_SKIN],
    { seeds: { color: [0.012, 0.01, 0.014], length: 0.017, width: 0.012, cell: 0.075, share: 0.55, from: 0, to: 0.8 } },
  ),
];

const COCOA: Dye = { absorb: [2.6, 6, 10], scatter: [0.5, 0.22, 0.12] };
const GINGER: Dye = { absorb: [0.1, 0.85, 2.7], scatter: [2.7, 1.35, 0.4] };
const VANILLA: Dye = { absorb: [0.06, 0.22, 0.7], scatter: [4.4, 4.0, 3.1] };
const RASPBERRY: Dye = { absorb: [0.14, 2.0, 1.0], scatter: [2.0, 0.35, 0.7] };
const MINT: Dye = { absorb: [1.0, 0.14, 0.42], scatter: [1.0, 2.3, 1.8] };
const MANGO: Dye = { absorb: [0.05, 0.5, 3.2], scatter: [0.9, 0.5, 0.04] };
const SKY: Dye = { absorb: [1.3, 0.35, 0.08], scatter: [1.0, 1.9, 2.7] };
const ROSE: Dye = { absorb: [0.08, 0.85, 0.35], scatter: [2.8, 1.5, 2.2] };
const LAVA: Dye = { absorb: [0.05, 1.6, 7], scatter: [3.6, 0.8, 0.03] };
const GLOW: Dye = { absorb: [0.02, 0.3, 2.6], scatter: [4.4, 3.2, 0.6] };
const TEALISH: Dye = { absorb: [2.4, 0.35, 0.5], scatter: [0.2, 1.5, 1.5] };
const PEEL: Dye = { absorb: [2.6, 0.75, 5], scatter: [0.7, 1.5, 0.25] };
const PULP: Dye = { absorb: [0.75, 0.14, 2.0], scatter: [1.7, 2.6, 0.5] };
const BUTTER: Dye = { absorb: [0.14, 0.12, 1.3], scatter: [3.2, 3.2, 1.2] };
const STONE: Dye = { absorb: [1.6, 4.2, 8], scatter: [1.5, 0.5, 0.15] };
const GRAPE: Dye = { absorb: [0.8, 2.6, 0.35], scatter: [0.8, 0.2, 1.6] };
const CHERRY: Dye = { absorb: [0.3, 4.2, 3.6], scatter: [0.9, 0.05, 0.06] };
const LEMON: Dye = { absorb: [0.06, 0.16, 3.4], scatter: [1.6, 1.35, 0.06] };
const NIGHT: Dye = { absorb: [1.5, 2.0, 0.5], scatter: [0.35, 0.2, 1.0] };
const NEBULA: Dye = { absorb: [0.35, 2.0, 0.4], scatter: [1.6, 0.25, 1.5] };

const DEEP: Dye = { absorb: [2.4, 1.8, 0.4], scatter: [0.1, 0.14, 0.9] };

const laid = (id: string, name: string, swatch: string, juice: string, bands: readonly Dye[], lay: Lay, more: Partial<Pattern> = {}): Flavour =>
  mixed({ id, name, swatch, juice, haze: 1.2, bubbles: 0, anisotropy: 0.4 }, { bands, soft: 0.02, rounds: [0, 1, 0], lay, ...more });

/** Those that come later, and show what they are when they are cut. */
const SWEETS: readonly Flavour[] = [
  laid("mango", "Mango and milk", "#ffa51f", "orange", [MANGO, MANGO, CREAM, CREAM, CREAM, CREAM, CREAM, MANGO], shells(0.1, 0.2, 0.3)),
  laid("candy", "Candy shells", "#35c9b4", "lychee", [MINT, CREAM, ROSE, CREAM, LEMON, CREAM, GRAPE, MINT], shells(0.08, 0.14, 0.22, 0.28, 0.36, 0.42)),
  laid("truffle", "Raspberry truffle", "#e2386e", "strawberry", [RASPBERRY, COCOA, CREAM, ROSE, CREAM, CREAM, RASPBERRY, RASPBERRY], shells(0.11, 0.2, 0.31, 0.39)),
  laid("roulade", "Roulade", "#e8508a", "strawberry", [RASPBERRY, RASPBERRY, RASPBERRY, RASPBERRY, RASPBERRY, CREAM, CREAM, CREAM], rolled, { rounds: [0, 1 / 0.33, 0], spin: 1 }),
  laid("ginger", "Ginger cat", "#f2a052", "orange", [GINGER, GINGER, VANILLA, VANILLA, GINGER, GINGER, COCOA, COCOA], face),
  laid("saturn", "Planet", "#3aa7a0", "blueberry", [ROSE, TEALISH, SKY, COCOA, LAVA, LAVA, GLOW, GLOW], globe),
  laid("avocado", "Avocado", "#7fae3a", "lime", [PEEL, PULP, PULP, BUTTER, BUTTER, STONE, STONE, PEEL], stoned),
  laid("gateau", "Layer cake", "#f0c7a0", "strawberry", [CHERRY, CREAM, CREAM, GINGER, GINGER, CREAM, RASPBERRY, RASPBERRY], tiered),
  laid("peppermint", "Peppermint", "#f0405a", "strawberry", [CREAM, CREAM, CREAM, CREAM, CHERRY, CHERRY, CHERRY, CHERRY], windmill, { rounds: [0, 0.9, 0], spin: 6 }),
  mixed(
    { id: "floss", name: "Cotton candy", swatch: "#f7a8d8", haze: 2, bubbles: 0, anisotropy: 0.4 },
    { bands: [ROSE, ROSE, ROSE, CREAM, SKY, SKY, SKY, CREAM], rounds: [0.2, 0.55, 0.1], swirl: 0.24, soft: 0.1 },
  ),
  fruit(
    "galaxy", "Galaxy", "#5b3fc4", "", "blueberry", [NEBULA, NEBULA, NEBULA, NIGHT, NIGHT, NIGHT, DEEP, DEEP],
    { seeds: { color: [2.6, 2.5, 3.0], length: 0.016, width: 0.016, cell: 0.15, share: 0.42, from: 0, to: 0.97 } },
  ),
  laid("medusa", "Moon jelly", "#c08cf0", "blueberry", [NIGHT, NIGHT, NIGHT, NEBULA, NEBULA, ROSE, SKY, SKY], bell),
];

/** What the jelly itself can be made of. */
export const FLAVOURS: readonly Flavour[] = [...SOLID, ...FRUITS, ...SWEETS];

/** Those of one colour. */
export const PLAIN: readonly Flavour[] = FLAVOURS.filter(({ pattern }) => !pattern);

/** What a jelly can be filled with. */
export const LIQUIDS: readonly Flavour[] = [
  { id: "honey", name: "Honey", swatch: "#f0a010", absorb: [0.14, 1.0, 4.6], scatter: [0.75, 0.42, 0.04], haze: 0, bubbles: 0, anisotropy: 0.6 },
  { id: "cherry", name: "Cherry syrup", swatch: "#b00a24", absorb: [0.5, 5.2, 4.2], scatter: [0.75, 0.02, 0.06], haze: 0, bubbles: 0, anisotropy: 0.6 },
  { id: "raspberry", name: "Blue raspberry", swatch: "#1479e6", absorb: [4.6, 1.5, 0.16], scatter: [0.03, 0.3, 1.1], haze: 0, bubbles: 0, anisotropy: 0.6 },
];

/** What must not be cut. No jelly at all, so only the sky knows how it looks. */
export const HAZARD: Flavour = { id: "hazard", name: "Burr", swatch: "#ff4a1c", absorb: [9, 9, 9], scatter: [0, 0, 0], haze: 0, bubbles: 0, anisotropy: 0 };

/** Everything that the shaders know by number. */
export const MEDIA: readonly Flavour[] = [...FLAVOURS, HAZARD, ...LIQUIDS];
export const PATTERNS: readonly Pattern[] = MEDIA.flatMap(({ pattern }) => pattern ?? []);

export const juiceIndex = (flavour: Flavour): number => mediumIndex(MEDIA.find(({ id }) => id === flavour.juice) ?? flavour);

export function mediumIndex({ id }: Flavour): number {
  const index = MEDIA.findIndex((medium) => medium.id === id);
  if (index < 0) throw new Error(`Unknown flavour: ${id}`);
  return index;
}
