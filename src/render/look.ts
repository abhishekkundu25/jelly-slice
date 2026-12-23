import type { MouldId } from "../core/types";
import type { Flavour } from "./flavours";

/** What a jelly is made of. */
export interface Look {
  readonly flavour: Flavour;
  /** The liquid in its pocket, if it has one. That can have run out. */
  readonly filling?: Flavour | null;
  /** Whether it is, or was, a jelly with liquid inside, which is clearer than others. */
  readonly clear?: boolean;
  /** What it was made in, which tells where the middle of a fruit is. */
  readonly mould?: MouldId;
  /** Not to be cut. */
  readonly hazard?: boolean;
}
