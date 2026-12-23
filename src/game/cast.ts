/** Who flies, and what one can count on when seeing them. A mould of its own means a behaviour of its own. */
import type { MouldId } from "../core/types.ts";
import type { LiquidId } from "./contract.ts";
import type { Random } from "./random.ts";

export type Kind = "plain" | "small" | "giant" | "bear" | "bunny" | "duck" | "octopus" | "heart" | "star" | "gold" | "burr" | "medusa";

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
  /** Rises straight up with others of its kind, one after the other, and trails its arms. */
  medusa: { moulds: ["medusa"], flavours: ["medusa"], liquid: null, size: 1.1, spin: 0.04 },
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

/** Moulds of others that come later. Each has a colour that only it has, and shows inside what it is. */
const OWN: Partial<Record<MouldId, string>> = { roll: "roulade", cat: "ginger", avocado: "avocado", cake: "gateau", planet: "saturn", medusa: "medusa", egg: "lychee" };
/** Colours that lie in shells or in a windmill, where no pocket of liquid can be. */
const SOLID: readonly string[] = ["candy", "mango", "peppermint", "truffle"];

/** Whether liquid can be in it. */
export const holds = (mould: MouldId, flavour: string): boolean => mould === "egg" || (!OWN[mould] && !SOLID.includes(flavour));

/** Somebody who is there from a certain round on: a colour for ordinary jellies, or a mould. */
interface Guest {
  /** The first round of somebody in which it can come. In that one it does. */
  readonly round: number;
  readonly colour?: string;
  readonly mould?: MouldId;
  /** In whose place it comes, if that is not an ordinary one, and the pattern in which one meets it. */
  readonly kind?: Kind;
  readonly pattern?: "picnic" | "bloom" | "giant";
}

/** Nothing tells that they come, and nothing has to be done for it. One only meets somebody new now and then, for a long time. */
export const GUESTS: readonly Guest[] = [
  { round: 2, colour: "candy" },
  { round: 3, mould: "roll" },
  { round: 4, colour: "mango" },
  // It is full of honey like a bear, and as slow.
  { round: 5, mould: "egg", kind: "bear", pattern: "picnic" },
  { round: 7, colour: "peppermint" },
  { round: 8, mould: "avocado" },
  { round: 10, mould: "cat" },
  { round: 12, colour: "floss" },
  { round: 15, mould: "medusa", kind: "medusa", pattern: "bloom" },
  { round: 18, colour: "truffle" },
  { round: 22, mould: "cake" },
  { round: 26, colour: "galaxy" },
  { round: 30, mould: "planet", kind: "giant", pattern: "giant" },
];

/** What the jellies of some waves have in common, so that one can say what these were like. */
export interface Face {
  readonly moulds: readonly MouldId[];
  readonly flavours: readonly string[];
  /** Who has come. */
  readonly guests: readonly Guest[];
}

/** `round` is that of somebody. With `isFirst` whoever comes for the first time in this round does so now. */
export function faceOf(dice: Random, round: number, isFirst: boolean): Face {
  const moulds = dice.shuffle(CAST.plain.moulds).slice(0, 2), flavours = dice.shuffle(CAST.plain.flavours).slice(0, dice.chance(0.5) ? 2 : 3);
  const there = GUESTS.filter((guest) => guest.round <= round), fresh = isFirst ? there.filter((guest) => guest.round === round) : [];
  const invite = (chance: number, list: readonly Guest[]) => {
    const comes = dice.chance(chance), one = dice.next();
    return fresh.find((guest) => list.includes(guest)) ?? (comes && list.length ? list[Math.floor(one * list.length)]! : null);
  };
  const colour = invite(0.75, there.filter((guest) => guest.colour)), other = invite(0.8, colour && fresh.includes(colour) ? [] : there.filter((guest) => guest.mould));
  // There is always an old one, which can hold liquid. A new colour has the ordinary ones for itself.
  if (colour) flavours[0] = colour.colour!;
  if (other && !other.kind) moulds[0] = other.mould!;
  return { moulds, flavours, guests: [colour, other].filter((guest) => guest !== null) };
}

/** Animals and all that means something keep their own looks, by which one knows them. */
export function dress(kind: Kind, dice: Random, face: Face | null = null, isFilled = false): { mould: MouldId; flavour: string } {
  const guest = face?.guests.find((one) => one.kind === kind && one.mould), colour = face?.guests.find((one) => one.colour)?.colour;
  let { moulds, flavours } = (kind === "plain" && face) || CAST[kind];
  if (guest) moulds = [guest.mould!];
  else if (colour && !isFilled && (kind === "bunny" || kind === "octopus")) flavours = [colour];
  if (isFilled) [moulds, flavours] = [moulds.filter((mould) => holds(mould, "")), flavours.filter((flavour) => !SOLID.includes(flavour))];
  const mould = dice.pick(moulds), flavour = dice.pick(flavours);
  return { mould, flavour: OWN[mould] ?? flavour };
}
