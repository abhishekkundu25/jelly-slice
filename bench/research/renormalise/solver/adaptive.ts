import type { BodyShape, BodyState, CutResult, ToolCollider, Vec3 } from "../../../../src/core/types.ts";
import { deformSurface } from "../../../../src/geometry/index.ts";
import { Body, inheritedOf } from "./body.ts";
import { coarsen } from "./coarsen.ts";
import { renormalised } from "./couplings.ts";
import { World } from "./index.ts";

/** Substeps per second while all moving jelly is wide, and while some is fine. */
const WIDE_RATE = 360, FINE_RATE = 480;
const FACTOR = 2;
/** Seconds that jelly stays fine after a hand, a tool or a cut has let go of it. */
const LINGER = 0.5;
/** Seconds in which the skin glides from where the fine cells had it to where the wide ones have it. */
const GLIDE = 0.3;
/** How near a tool comes before it finds fine jelly, in units of length. */
const NEAR = 0.35;
/** Jelly with fewer wide cells than this stays fine. */
export const LEAST_CELLS = 60;

/** Wide jelly that turns fine as soon as something touches it that knows more than a wide cell can tell. */
export class Adaptive extends World {
  /** Seconds since each body last needed fine cells. */
  private readonly idle = new Map<number, number>();
  readonly leastCells: number;
  /** What the skin of a body that has just become wide still lacks, and for how long. */
  private readonly gaps = new Map<number, { readonly gap: Float32Array; left: number }>();

  constructor(leastCells = LEAST_CELLS) {
    super(WIDE_RATE, renormalised);
    this.leastCells = leastCells;
  }

  /** Takes fine shapes only. */
  override addBody(shape: BodyShape, offset: Vec3, velocity?: Vec3): BodyState {
    const wide = coarsen(shape, FACTOR);
    return super.addBody(this.worth(wide) ? wide : coarsen(shape, 1), offset, velocity);
  }

  private worth(wide: BodyShape): boolean {
    return wide.lattice.fill.length >= this.leastCells;
  }

  isWide(body: BodyState): boolean {
    return (inheritedOf.get(body.shape)?.factor ?? 1) > 1;
  }

  /** Makes a body fine and keeps it so for a while. To be called before a cut, which works on the state it returns. */
  focus(id: number): BodyState | undefined {
    const body = this.bodies.get(id);
    if (!body) return undefined;
    this.idle.set(id, 0);
    this.gaps.delete(id);
    return this.isWide(body) ? this.exchange(id, coarsen(inheritedOf.get(body.shape)!.shape, 1)) ?? body : body;
  }

  override grab(id: number, point: Vec3, radius: number): number {
    this.focus(id);
    return super.grab(id, point, radius);
  }

  override splitBody(id: number, result: CutResult, welded: boolean): BodyState[] {
    const pieces = super.splitBody(id, { ...result, pieces: result.pieces.map((piece) => ({ ...piece, shape: coarsen(piece.shape, 1) })) }, welded);
    this.idle.delete(id);
    for (const piece of pieces) this.idle.set(piece.id, 0);
    return pieces;
  }

  private widen(body: Body, wide: BodyShape): void {
    const before = skinOf(body), next = this.exchange(body.id, wide);
    if (next) this.gaps.set(body.id, { gap: skinOf(next).map((x, i) => before[i] - x), left: GLIDE });
  }

  /** Adds to a skin what hides the change of cells. For drawing only. */
  glide(id: number, skin: Float32Array): void {
    const gap = this.gaps.get(id);
    if (!gap) return;
    const t = gap.left / GLIDE, share = t * t * (3 - 2 * t);
    for (let i = 0; i < skin.length; i++) skin[i] += share * gap.gap[i];
  }

  override step(dt: number): void {
    for (const [id, gap] of this.gaps) if ((gap.left -= dt) <= 0 || !this.bodies.has(id)) this.gaps.delete(id);
    let fine = false;
    for (const body of [...this.bodies.values()] as Body[]) {
      const busy = body.held || body.welded || this.tools.some((tool) => near(tool, body));
      if (busy) this.focus(body.id);
      const idle = busy ? 0 : (this.idle.get(body.id) ?? LINGER) + dt;
      this.idle.set(body.id, idle);
      if (idle > LINGER && !this.isWide(body) && !body.asleep) {
        const wide = coarsen(inheritedOf.get(body.shape)!.shape, FACTOR);
        if (this.worth(wide)) this.widen(body, wide);
      }
      const now = this.bodies.get(body.id) as Body;
      fine ||= !this.isWide(now) && !now.asleep;
    }
    const rate = fine ? FINE_RATE : WIDE_RATE;
    if (rate !== this.rate) this.setRate(rate);
    super.step(dt);
  }
}

function skinOf(body: BodyState): Float32Array {
  const length = body.shape.surface.rest.length, surface = { position: new Float32Array(length), normal: new Float32Array(length) };
  deformSurface(body.shape, body.position, surface);
  return surface.position;
}

function near(tool: ToolCollider, { low, high }: Body): boolean {
  const reach = tool.type === "sphere" ? tool.radius : Math.hypot(...tool.halfExtents);
  const gap = [0, 1, 2].map((k) => Math.max(0, low[k] - tool.center[k], tool.center[k] - high[k]));
  return Math.hypot(...gap) < reach + NEAR;
}
