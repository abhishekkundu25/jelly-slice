import * as THREE from "three";
import { PUDDLE_CELL as CELL, PUDDLE_HALF, PUDDLE_TILE, PUDDLE_TILES, type Chart } from "../liquid/puddle";
import { TO_KEY } from "./environment";
import { mediumUniforms } from "./media";
import { floatTarget, ScreenPass, shader, TilePass } from "./passes";
import opticsChunk from "./shaders/optics.glsl?raw";
import poolFragment from "./shaders/pool.frag.glsl?raw";
import lightVertex from "./shaders/poollight.vert.glsl?raw";
import photonFragment from "./shaders/photon.frag.glsl?raw";

/** Texels across a cell. The curves between the cells are drawn at this resolution. */
const FINE = 5;
/** The same for their light, which is softer. A point is drawn for each of these. */
const LIGHT = 3;

/** The surface of the puddles as the shaders see it, which is smooth however coarse the grid is that they flow on. */
export class Pool {
  /** The smooth depth with its slopes along x and z, and what the liquid absorbs. */
  private readonly shape = floatTarget(1, 1, { count: 2 });
  /** What is left of the direct light on the stone below and around. */
  private readonly light = floatTarget(1, 1);
  private cells = new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  private readonly tops = new THREE.DataTexture(new Float32Array(1), 1, 1, THREE.RedFormat, THREE.FloatType);
  private readonly tiles = new THREE.InstancedBufferAttribute(new Uint16Array(2 * PUDDLE_TILES), 2);
  private readonly shapePass: ScreenPass;
  private readonly lightPass: TilePass;
  /** Around all liquid on the table. Empty when there is none. */
  readonly bounds = new THREE.Box3();
  readonly uniforms = {
    uPool: { value: this.shape.textures[0]! },
    uPoolDye: { value: this.shape.textures[1]! },
    uPoolLight: { value: this.light.texture },
    /** Where the maps begin on the table, and 1 by their size. */
    uPoolFrame: { value: new THREE.Vector4(0, 0, 1, 1) },
    /** Lowest and highest corner of the liquid. */
    uPoolArea: { value: new THREE.Vector4() },
    uPoolTop: { value: 0 },
    /** The greatest height in each tile and those around it, so that rays that pass over the puddles cost next to nothing. The maps hold nothing where it is 0. */
    uPoolTops: { value: this.tops },
  };

  /** `media` are the numbers of the liquids, at most four. */
  constructor(private readonly renderer: THREE.WebGLRenderer, media: readonly number[]) {
    const dyes = Array.from({ length: 4 }, (_, k) => mediumUniforms.uAbsorb.value[media[k] ?? media[0]!]!);
    this.shapePass = new ScreenPass(poolFragment, { uCells: { value: null }, uDyes: { value: dyes } }, { FINE, CELL });
    this.lightPass = new TilePass(this.tiles, shader({
      vertex: `#define PI ${Math.PI}\nprecision highp float;\n${opticsChunk}\n${lightVertex}`, fragment: photonFragment,
      uniforms: { ...this.uniforms, uToKey: { value: TO_KEY }, uTexel: { value: CELL / LIGHT } }, defines: { TILE: LIGHT * PUDDLE_TILE }, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false,
    }), (LIGHT * PUDDLE_TILE) ** 2);
  }

  get present(): boolean {
    return !this.bounds.isEmpty();
  }

  /** Draws the maps for a chart of the puddles. */
  show(chart: Chart | null): void {
    this.bounds.makeEmpty();
    this.uniforms.uPoolTop.value = 0;
    if (!chart) return;
    const { area, x0, z0, wide, high, top, cells, tops, tiles } = chart, { renderer, shape, light } = this;
    if (shape.width !== FINE * wide || shape.height !== FINE * high) {
      this.cells.dispose();
      this.tops.dispose();
      shape.setSize(FINE * wide, FINE * high);
      light.setSize(LIGHT * wide, LIGHT * high);
    }
    this.cells.image = { data: cells, width: wide, height: high };
    this.tops.image = { data: tops, width: wide / PUDDLE_TILE, height: high / PUDDLE_TILE };
    this.cells.needsUpdate = this.tops.needsUpdate = true;
    const edge = (cell: number) => cell * CELL - PUDDLE_HALF;
    this.bounds.set(new THREE.Vector3(edge(area.x0 - 1), 0, edge(area.z0 - 1)), new THREE.Vector3(edge(area.x1 + 2), top, edge(area.z1 + 2)));
    const { min, max } = this.bounds, { uPoolFrame, uPoolArea, uPoolTop } = this.uniforms;
    uPoolFrame.value.set(edge(x0), edge(z0), 1 / (wide * CELL), 1 / (high * CELL));
    uPoolArea.value.set(min.x, min.z, max.x, max.z);
    uPoolTop.value = top;
    this.shapePass.uniforms.uCells!.value = this.cells;
    this.tiles.array.set(tiles);
    this.tiles.clearUpdateRanges();
    this.tiles.addUpdateRange(0, tiles.length);
    this.tiles.needsUpdate = true;
    // Not tile by tile: two passes that share the list of tiles made the whole frame 3 ms slower in Chrome on a Mac.
    this.shapePass.draw(renderer, shape);
    this.lightPass.draw(renderer, light, tiles.length / 2);
  }

  dispose(): void {
    this.cells.dispose();
    this.tops.dispose();
    this.shape.dispose();
    this.light.dispose();
    this.shapePass.dispose();
    this.lightPass.dispose();
  }
}
