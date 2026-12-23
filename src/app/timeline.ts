import type { LiquidShot } from "../liquid";
import type { Piece } from "./lab";

/** Seconds of jelly time between two frames. Rewinding fills the gaps by interpolation. */
const INTERVAL = 1 / 30;
const LONGEST = 45 / INTERVAL;
/** Bytes of node positions kept at most. */
const BUDGET = 96e6;

interface Moment {
  readonly piece: Piece;
  /** Node positions. Shared with the frame before while the piece rests. */
  readonly position: Float32Array;
}

interface Frame {
  readonly moments: ReadonlyMap<number, Moment>;
  readonly liquid: LiquidShot;
  /** Some pieces were still joined by a half-finished cut or tear. */
  readonly welded: boolean;
  readonly bytes: number;
}

/** What the jelly did lately. Time in which nothing moved is left out, so rewinding goes straight to the action. */
export class Timeline {
  private frames: Frame[] = [];
  private bytes = 0;
  private sinceLast = Infinity;
  /** Whether the liquid has moved since the newest frame. */
  private flows = false;

  /** Position of the newest frame. Times are counted in frames and may be fractional. */
  get end(): number {
    return Math.max(0, this.frames.length - 1);
  }

  clear(): void {
    this.frames = [];
    this.bytes = 0;
    this.sinceLast = Infinity;
  }

  /** `flows` says whether the liquid has moved since the last call. */
  record(pieces: ReadonlyMap<number, Piece>, welded: boolean, dt: number, flows: boolean, save: () => LiquidShot): void {
    this.flows ||= flows;
    this.sinceLast += dt;
    const last = this.frames.at(-1);
    const changed = !last || last.moments.size !== pieces.size || [...pieces.keys()].some((id) => !last.moments.has(id));
    if (!changed && this.sinceLast < INTERVAL) return;
    let bytes = 0;
    const moments = new Map<number, Moment>();
    for (const [id, piece] of pieces) {
      const before = last?.moments.get(id);
      if (before && isStill(piece.state.position, before.position)) {
        moments.set(id, before);
        continue;
      }
      const position = piece.state.position.slice();
      bytes += position.byteLength;
      moments.set(id, { piece, position });
    }
    if (!changed && bytes === 0 && !this.flows) return;
    this.sinceLast = 0;
    const liquid = last && !changed && !this.flows ? last.liquid : save();
    if (liquid !== last?.liquid) bytes += liquid.bytes;
    this.flows = false;
    this.frames.push({ moments, liquid, welded, bytes });
    this.bytes += bytes;
    let old = 0;
    while (this.frames.length - old > LONGEST || (this.bytes > BUDGET && old < this.frames.length - 1)) this.bytes -= this.frames[old++]!.bytes;
    if (old > 0) this.frames.splice(0, old);
  }

  /** Writes the node positions at a moment into the pieces that existed then, and returns those pieces. */
  show(time: number): Piece[] {
    const index = Math.min(this.end, Math.max(0, Math.floor(time)));
    const frame = this.frames[index];
    if (!frame) return [];
    const next = this.frames[index + 1];
    const t = Math.min(1, Math.max(0, time - index));
    return [...frame.moments].map(([id, { piece, position }]) => {
      const out = piece.state.position;
      const later = next?.moments.get(id)?.position ?? position;
      if (later === position) out.set(position);
      else for (let i = 0; i < out.length; i++) out[i] = position[i]! + (later[i]! - position[i]!) * t;
      return piece;
    });
  }

  /** The liquid at a moment. */
  liquidAt(time: number): LiquidShot | undefined {
    return this.frames[Math.min(this.end, Math.max(0, Math.round(time)))]?.liquid;
  }

  /** Forgets everything after a moment. Returns the moment, moved back if needed to where nothing was half cut. */
  cutOff(time: number): number {
    let index = Math.min(this.end, Math.max(0, Math.floor(time)));
    while (index > 0 && this.frames[index]!.welded) index--;
    for (const { bytes } of this.frames.splice(index + 1)) this.bytes -= bytes;
    this.sinceLast = 0;
    return index;
  }
}

/** Jelly that hardly trembles counts as resting, or a calm table would fill the memory. */
function isStill(a: Float32Array, b: Float32Array): boolean {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 5e-4) return false;
  return true;
}
