import type { MouldId } from "../core/types";
import { CORES } from "../geometry";
import { openArena } from "./page";

/** The arena alone, for scripts: nothing moves until somebody calls `page.frame`. See docs/arena.md. */
const page = openArena(document.querySelector<HTMLCanvasElement>("#scene")!, Object.keys(CORES) as MouldId[]);
Object.assign(window, { page, arena: page.arena });
