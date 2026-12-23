import * as THREE from "three";

/** Pictures in a row that must need far less before the targets shrink. New targets cost time. */
const PATIENCE = 60;
/** The least size of a target. */
const LEAST = 256;

/**
 * The part of the screen that the targets of the jelly cover. A target costs time for every pixel it has, even if
 * nothing is drawn there, so they are only a little larger than the jelly. A shader gets the scale and shift that
 * lead from a place on screen to the same place in such a target.
 */
export class Pane {
  /** Pixels of the whole screen, and of the pane. */
  readonly screen = new THREE.Vector2(1, 1);
  readonly size = new THREE.Vector2(1, 1);
  /** The pixel of the screen where the pane begins. */
  readonly corner = new THREE.Vector2();
  readonly toPane = new THREE.Vector4(1, 1, 0, 0);

  /** Moves the pane, `scale` being the resolution of its screen relative to that of the corner and the size. */
  place(screen: THREE.Vector2, corner: THREE.Vector2, size: THREE.Vector2, scale = 1): void {
    this.screen.copy(screen);
    this.corner.copy(corner).multiplyScalar(scale);
    this.size.copy(size).multiplyScalar(scale).ceil();
    this.toPane.set(screen.x / this.size.x, screen.y / this.size.y, -this.corner.x / this.size.x, -this.corner.y / this.size.y);
  }

  copy(from: Pane): void {
    this.place(from.screen, from.corner, from.size);
  }

  get whole(): boolean {
    return this.size.equals(this.screen);
  }

  /** Makes the target as large as the pane, and lets everything that is drawn into it go to its place on screen. */
  open(target: THREE.WebGLRenderTarget): void {
    const { x, y } = this.size;
    if (target.width !== x || target.height !== y) target.setSize(x, y);
    target.viewport.set(-this.corner.x, -this.corner.y, this.screen.x, this.screen.y);
  }

  /** An area of the screen as seen from the corner of the pane. */
  inside(area: THREE.Vector4): THREE.Vector4 {
    return new THREE.Vector4(area.x - this.corner.x, area.y - this.corner.y, area.z, area.w);
  }
}

/** What a shader needs to follow rays in coordinates of a pane. */
export class Guide {
  readonly uniforms = {
    uToPane: { value: new THREE.Matrix4() },
    uOnScreen: { value: new THREE.Vector4() },
    uLast: { value: new THREE.Vector4() },
    uNext: { value: new THREE.Vector4() },
    uEdge: { value: new THREE.Vector4() },
    uJellyArea: { value: new THREE.Vector4() },
  };

  constructor(private readonly pane: Pane) {}

  /** `area` is where the jelly is on a screen of the size `whole`, or null for anywhere. */
  point(viewProjection: THREE.Matrix4, area: THREE.Vector4 | null, whole: THREE.Vector2, last: Pane, next: Pane): void {
    const { uToPane, uOnScreen, uLast, uNext, uEdge, uJellyArea } = this.uniforms;
    const { x: sx, y: sy, z: tx, w: ty } = this.pane.toPane;
    uToPane.value.set(sx, 0, 0, sx - 1 + 2 * tx, 0, sy, 0, sy - 1 + 2 * ty, 0, 0, 1, 0, 0, 0, 0, 1).multiply(viewProjection);
    uEdge.value.set(tx, ty, sx + tx, sy + ty);
    uOnScreen.value.set(1 / sx, 1 / sy, -tx / sx, -ty / sy);
    for (const [there, { toPane }] of [[uLast.value, last], [uNext.value, next]] as const)
      there.set(toPane.x / sx, toPane.y / sy, toPane.z - (tx * toPane.x) / sx, toPane.w - (ty * toPane.y) / sy);
    const { x, y, z, w } = area ?? new THREE.Vector4(0, 0, whole.x, whole.y);
    uJellyArea.value.set((x / whole.x) * sx + tx, (y / whole.y) * sy + ty, ((x + z) / whole.x) * sx + tx, ((y + w) / whole.y) * sy + ty);
  }
}

/**
 * Panes begin at a multiple of this, so that pixels are paired like on the whole screen, at half size too. Shaders
 * compare the two of a pair to see how fast something changes.
 */
const GRID = 4;
/** Above this share of the screen a pane saves too little. */
const MOST = 0.5;
const down = (pixels: number) => Math.floor(pixels / GRID) * GRID;

/**
 * Chooses a size for the panes that changes rarely. A side is a power of two or all of the screen, because then the
 * way from the screen to the pane rounds nothing, and the jelly looks the same to the last bit.
 */
export class PaneSize {
  readonly size = new THREE.Vector2();
  private unused = 0;

  /** The corner for an area of the screen, or for all of it. */
  fit(area: THREE.Vector4 | null, screen: THREE.Vector2): THREE.Vector2 {
    const { size } = this;
    const side = { x: screen.x, y: screen.y };
    if (area) {
      side.x = sideFor(area.x, area.z, screen.x);
      side.y = sideFor(area.y, area.w, screen.y);
    }
    if (side.x * side.y > MOST * screen.x * screen.y) side.x = screen.x, side.y = screen.y;
    const enough = area && covers(area.x, area.z, size.x, screen.x) && covers(area.y, area.w, size.y, screen.y);
    this.unused = side.x * side.y < size.x * size.y ? this.unused + 1 : 0;
    if (!enough || this.unused > PATIENCE) size.set(side.x, side.y);
    if (!area || size.equals(screen)) return new THREE.Vector2();
    return new THREE.Vector2(cornerFor(area.x, area.z, size.x, screen.x), cornerFor(area.y, area.w, size.y, screen.y));
  }
}

const cornerFor = (from: number, length: number, side: number, screen: number) => down(THREE.MathUtils.clamp(from + (length - side) / 2, 0, screen - side));

/** Whether a pane of this side holds the area. At the far end of the screen the grid may leave out the last pixels. */
function covers(from: number, length: number, side: number, screen: number): boolean {
  if (side === screen) return true;
  const corner = cornerFor(from, length, side, screen);
  return Math.log2(side) % 1 === 0 && side < screen && corner <= from && corner + side >= from + length;
}

function sideFor(from: number, length: number, screen: number): number {
  const side = Math.max(2 ** Math.ceil(Math.log2(length + GRID)), LEAST);
  return covers(from, length, side, screen) ? side : screen;
}
