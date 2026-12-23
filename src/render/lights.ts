import * as THREE from "three";
import { shader } from "./passes";
import trailVertex from "./shaders/air/trail.vert.glsl?raw";
import trailFragment from "./shaders/air/trail.frag.glsl?raw";
import sparkVertex from "./shaders/air/spark.vert.glsl?raw";
import sparkFragment from "./shaders/air/spark.frag.glsl?raw";

type Rgb = readonly [number, number, number];

/** What a spark can be. The same numbers are in spark.vert.glsl. */
export const Spark = {
  /** A small round drop that falls. */
  Bead: 0,
  /** A line of light, from `x`, `y` on along `dx`, `dy`. */
  Flash: 1,
  /** A thin ring that gets as large as `size`. */
  Ring: 2,
  /** A streak that flies and gets slower. */
  Glint: 3,
  /** A dark ring with an ember on its edge. */
  Gloom: 4,
  /** A star with four points that opens and closes. */
  Star: 5,
  /** Bent light from `x`, `y` to `dx`, `dy` from there. `size` is how wide it is. */
  Arc: 6,
} as const;

export interface SparkOptions {
  readonly kind: (typeof Spark)[keyof typeof Spark];
  readonly x: number;
  readonly y: number;
  /** Metres in a second, or for a line or an arc where it ends, seen from its start. */
  readonly dx?: number;
  readonly dy?: number;
  readonly size: number;
  /** Seconds. */
  readonly life: number;
  /** As the screen shows it, from 0 to 1, and how strong. */
  readonly color: Rgb;
  readonly power?: number;
  /** Seconds from now. */
  readonly wait?: number;
  /** Downward acceleration. */
  readonly fall?: number;
}

const MOST = 320, FLOATS = 12;

/**
 * Everything that is only light, over the finished picture, at the full size of the screen whatever the jelly is drawn
 * with: the trail of the blade, flashes, beads. Each knows its whole way at birth, so that they cost the page nothing.
 */
export class Lights {
  readonly scene = new THREE.Scene();
  /** Seconds. Those that fall follow the time of the world, and light its own. */
  time = 0;
  worldTime = 0;
  /** Colour of the trail, 0 to 1 from cold to white hot. */
  heat = 0;
  /** Width of the trail in metres. */
  width = 0.1;
  private readonly trail: THREE.Mesh;
  private readonly points: THREE.InterleavedBuffer;
  private readonly sparks: THREE.Mesh;
  private readonly data = new THREE.InstancedInterleavedBuffer(new Float32Array(MOST * FLOATS), FLOATS).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
  private readonly uniforms;
  private next = 0;
  /** When the last of them is gone. */
  private until = 0;
  private worldUntil = 0;

  constructor(half: THREE.Vector2, private readonly samples: number) {
    this.uniforms = { uHalf: { value: half }, uTime: { value: 0 }, uWorldTime: { value: 0 }, uHeat: { value: 0 }, uWidth: { value: 0.1 } };
    const over = { uniforms: this.uniforms, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide } as const;

    const line = new THREE.BufferGeometry(), index: number[] = [];
    this.points = new THREE.InterleavedBuffer(new Float32Array(12 * samples), 6).setUsage(THREE.DynamicDrawUsage) as THREE.InterleavedBuffer;
    line.setAttribute("aPlace", new THREE.InterleavedBufferAttribute(this.points, 4, 0));
    line.setAttribute("aAcross", new THREE.InterleavedBufferAttribute(this.points, 2, 4));
    for (let i = 0; i < samples - 1; i++) index.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 2, 2 * i + 1, 2 * i + 3);
    line.setIndex(index);
    this.trail = new THREE.Mesh(line, shader({ vertex: trailVertex, fragment: trailFragment, ...over }));

    const squares = new THREE.InstancedBufferGeometry();
    squares.setIndex([0, 1, 2, 2, 1, 3]);
    (this.data.array as Float32Array).fill(-1e3);
    squares.setAttribute("aWay", new THREE.InterleavedBufferAttribute(this.data, 4, 0));
    squares.setAttribute("aTime", new THREE.InterleavedBufferAttribute(this.data, 4, 4));
    squares.setAttribute("aColor", new THREE.InterleavedBufferAttribute(this.data, 4, 8));
    squares.instanceCount = MOST;
    this.sparks = new THREE.Mesh(squares, shader({ vertex: sparkVertex, fragment: sparkFragment, ...over }));
    this.sparks.renderOrder = -1;
    for (const mesh of [this.trail, this.sparks]) {
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
  }

  /** `points` has x, y, width and place for each, `count` how many there are. */
  setTrail(points: Float32Array, count: number): void {
    this.trail.visible = count > 1;
    if (count < 2) return;
    const buffer = this.points, to = buffer.array as Float32Array;
    let nx = 0, ny = 1;
    for (let i = 0; i < this.samples; i++) {
      const at = 4 * i, before = Math.max(0, at - 4), after = Math.min(4 * (count - 1), at + 4);
      const dx = points[after]! - points[before]!, dy = points[after + 1]! - points[before + 1]!, long = Math.hypot(dx, dy);
      if (long > 1e-5) (nx = -dy / long), (ny = dx / long);
      for (let side = 0; side < 2; side++) {
        const k = 6 * (2 * i + side);
        to[k] = points[at]!, to[k + 1] = points[at + 1]!, to[k + 2] = nx, to[k + 3] = ny;
        to[k + 4] = (2 * side - 1) * points[at + 2]!, to[k + 5] = points[at + 3]!;
      }
    }
    buffer.needsUpdate = true;
  }

  add({ kind, x, y, dx = 0, dy = 0, size, life, color, power = 1, wait = 0, fall = 0 }: SparkOptions): void {
    const world = kind === Spark.Bead, born = (world ? this.worldTime : this.time) + wait, at = FLOATS * this.next;
    (this.data.array as Float32Array).set([x, y, dx, dy, born, life, size, kind, ...color.map((c) => c * power), fall], at);
    this.data.addUpdateRange(at, FLOATS);
    this.data.needsUpdate = true;
    this.next = (this.next + 1) % MOST;
    if (world) this.worldUntil = Math.max(this.worldUntil, born + life);
    else this.until = Math.max(this.until, born + life);
  }

  clear(): void {
    this.until = this.worldUntil = 0;
  }

  /** Whether there is anything to draw. */
  prepare(): boolean {
    const { uTime, uWorldTime, uHeat, uWidth } = this.uniforms;
    uTime.value = this.time;
    uWorldTime.value = this.worldTime;
    uHeat.value = this.heat;
    uWidth.value = this.width;
    this.sparks.visible = this.time < this.until || this.worldTime < this.worldUntil;
    return this.sparks.visible || this.trail.visible;
  }

  dispose(): void {
    for (const { geometry, material } of [this.trail, this.sparks]) {
      geometry.dispose();
      (material as THREE.Material).dispose();
    }
  }
}
