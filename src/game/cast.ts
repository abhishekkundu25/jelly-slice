/** Who flies, and what one can count on when seeing them. A mould of its own means a behaviour of its own. */
import type { MouldId } from "../core/types.ts";
import type { LiquidId } from "./contract.ts";
import type { Random } from "./random.ts";

export type Kind = "plain" | "small" | "giant" | "bear" | "bunny" | "duck" | "octopus" | "heart" | "star" | "gold" | "burr";

interface Role {
  readonly moulds: readonly MouldId[];
  readonly flavours: readonly string[];
  /** What it holds, or null if it is solid unless the wave wants it filled. */
  readonly liquid: LiquidId | null;
  /** Radius, where 1 is an ordinary jelly. */
  readonly size: number;
  /** Turns in a second. */
  readonly spin: number;
  /** Costs no heart when it falls. Everything that shines is a gift. */
  readonly gift?: true;
}

const FRUITS = ["watermelon", "clementine", "kiwi", "dragon"];
const PLAIN = ["strawberry", "lime", "orange", "blueberry", "lychee"];

export const CAST: Record<Kind, Role> = {
  plain: { moulds: ["cube", "dome", "pudding", "ring", "wheel", "wedge"], flavours: [...PLAIN, ...FRUITS], liquid: null, size: 1, spin: 0.35 },
  /** Little puddings and cubes, which come in rains. */
  small: { moulds: ["cube", "dome", "wheel"], flavours: PLAIN, liquid: null, size: 0.72, spin: 0.7 },
  /** Stays long, takes many cuts, and is full of honey. */
  giant: { moulds: ["pudding"], flavours: ["watermelon", "marble", "dragon"], liquid: "honey", size: 1.75, spin: 0.08 },
  /** The bear has the honey. */
  bear: { moulds: ["bear"], flavours: ["orange", "cola"], liquid: "honey", size: 1.2, spin: 0.12 },
  /** Low, quick hops, in a row. */
  bunny: { moulds: ["bunny"], flavours: ["lychee", "strawberry"], liquid: null, size: 0.9, spin: 0.15 },
  /** Flies across from side to side. */
  duck: { moulds: ["duck"], flavours: ["lime", "blueberry", "orange"], liquid: "raspberry", size: 0.95, spin: 0.1 },
  /** Whirls, and every piece of it is worth double. */
  octopus: { moulds: ["octopus"], flavours: ["pinwheel", "dragon"], liquid: null, size: 1.05, spin: 1.1 },
  /** Only ever two, which want one stroke. */
  heart: { moulds: ["heart"], flavours: ["strawberry"], liquid: "cherry", size: 0.95, spin: 0, gift: true },
  /** Starts weightless. Nothing else is a star, and nothing else has all the colours. */
  star: { moulds: ["star"], flavours: ["rainbow"], liquid: null, size: 1.1, spin: 0.25, gift: true },
  /** The rare one. */
  gold: { moulds: ["duck"], flavours: ["sunset"], liquid: "honey", size: 0.8, spin: 0.4, gift: true },
  /** Whoever draws it makes it hard, matt and full of thorns. The mould only says how large it is. */
  burr: { moulds: ["burr"], flavours: ["cola"], liquid: null, size: 0.8, spin: 0.2 },
};

/** What an ordinary jelly is filled with. */
export const FILLING: LiquidId = "cherry";

/** Kinds that may be filled when a wave asks for it. */
export const FILLABLE: readonly Kind[] = ["plain", "small", "octopus", "bunny"];

/** What the ordinary jellies of some waves have in common, so that one can say what these were like. */
export interface Face {
  readonly moulds: readonly MouldId[];
  readonly flavours: readonly string[];
}

export const faceOf = (dice: Random): Face => ({
  moulds: dice.shuffle(CAST.plain.moulds).slice(0, 2),
  flavours: dice.shuffle(CAST.plain.flavours).slice(0, dice.chance(0.5) ? 2 : 3),
});

/** All others keep their own looks, by which one knows them. */
export const dress = (kind: Kind, dice: Random, face: Face | null = null): { mould: MouldId; flavour: string } => {
  const { moulds, flavours } = (kind === "plain" && face) || CAST[kind];
  return { mould: dice.pick(moulds), flavour: dice.pick(flavours) };
};
