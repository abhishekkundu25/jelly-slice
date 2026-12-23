import type { Disc, FlatArena } from "../game/flat";
import { SIZE } from "../game/tuning";
import type { JellyArena } from ".";
import { EYE } from "./feel";

/** Shows the real arena as one made of circles, for players made of code. See src/game/players.ts. */
export function asFlat(arena: JellyArena): FlatArena {
  const discs = new Map<number, Disc>();
  const look = () => {
    for (const id of discs.keys()) if (!arena.pieces.has(id)) discs.delete(id);
    for (const [id, { state: { middle: [x, y, z], drift: [vx, vy] }, jelly: { toss }, share, goal, fades }] of arena.pieces) {
      if (fades < Infinity) {
        discs.delete(id);
        continue;
      }
      const near = EYE / (EYE - z), now = { x: x * near, y: y * near, vx: vx * near, vy: vy * near, goal: goal && toss.peak }, known = discs.get(id);
      if (known) Object.assign(known, now);
      else discs.set(id, { toss, share, r: toss.size * SIZE.mould[toss.mould] * Math.cbrt(share), inside: null, ...now });
    }
  };
  return {
    get half() {
      return arena.half;
    },
    get time() {
      return arena.time;
    },
    get discs() {
      return [...discs.values()];
    },
    get waiting() {
      return arena.expected;
    },
    get weightless() {
      return arena.weightless;
    },
    do: (command) => arena.do(command),
    stroke: (phase, at) => arena.stroke(phase, at),
    step(dt) {
      const events = arena.step(dt);
      look();
      return events;
    },
  };
}
