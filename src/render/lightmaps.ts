import * as THREE from "three";
import { TO_KEY } from "./environment";
import type { Cores } from "./cores";
import { mediumUniforms } from "./media";
import type { Pool } from "./pool";
import opticsChunk from "./shaders/optics.glsl?raw";
import mediumChunk from "./shaders/medium.glsl?raw";
import pocketsChunk from "./shaders/pockets.glsl?raw";
import { clear, floatTarget, PointPass, ScreenPass, shader, type Uniforms } from "./passes";
import lightVertex from "./shaders/lightspace.vert.glsl?raw";
import depthFragment from "./shaders/lightdepth.frag.glsl?raw";
import blockFragment from "./shaders/lightblock.frag.glsl?raw";
import blockHeightFragment from "./shaders/blockheight.frag.glsl?raw";
import surfaceFragment from "./shaders/lightsurface.frag.glsl?raw";
import contactFragment from "./shaders/contact.frag.glsl?raw";
import photonVertex from "./shaders/photon.vert.glsl?raw";
import photonFragment from "./shaders/photon.frag.glsl?raw";
import coverFragment from "./shaders/cover.frag.glsl?raw";
import penumbraFragment from "./shaders/penumbra.frag.glsl?raw";
import shadowChunk from "./shaders/shadow.glsl?raw";
import keyFragment from "./shaders/keymap.frag.glsl?raw";
import ambientFragment from "./shaders/ambient.frag.glsl?raw";
import dryFragment from "./shaders/dry.frag.glsl?raw";
import ambientMixFragment from "./shaders/ambientmix.frag.glsl?raw";

const AMBIENT_SIZE = 256;
/** Blocks across the maps of what stands in the light. Divides every `map` of LightDetail. */
const COVER_SIZE = 64;
const FIRST_BLOCK = 4;
/** Texels across the map of scattered light, which has no detail. */
const SOFT_SIZE = 256;
const WET_SIZE = 768;
const WET_HALF = 7.5;
const DRYING_SECONDS = 7;
const CREEP_RATE = 6;
/** Seconds between two looks at the film while nothing moves, and the longest step it takes. */
const FILM_INTERVAL = 0.1;
const FILM_STEP = 1 / 30;
const TIGHT_BLUR = 0.055;
const WIDE_BLUR = 0.42;
/** Table area covered by the light maps never shrinks below this half size. */
const MIN_HALF = 2;

export interface LightDetail {
  /** Texels across the maps of the direct light. */
  map: number;
  /** Photons across that light: those that refract sharply and those that stand for scattered light. */
  photons: number;
  softPhotons: number;
}

export interface Bounds {
  min: THREE.Vector3;
  max: THREE.Vector3;
}

/**
 * Everything the light does to the table. All maps share one parametrisation: a point is projected
 * along the light onto y = 0 and looked up by its x and z there.
 */
export class LightMaps {
  readonly region = new THREE.Vector3(0, 0, 3);
  readonly depth = floatTarget(1, 1);
  readonly near = floatTarget(1, 1, { depthBuffer: true });
  readonly key = floatTarget(1, 1, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  readonly ambient = floatTarget(AMBIENT_SIZE, AMBIENT_SIZE);
  /** Moist film left on the table. */
  wet = floatTarget(WET_SIZE, WET_SIZE);
  private wetBefore = floatTarget(WET_SIZE, WET_SIZE);
  private readonly far = floatTarget(1, 1, { depthBuffer: true });
  private readonly photons = floatTarget(1, 1);
  private readonly softPhotons = floatTarget(1, 1);
  private readonly finerCover = floatTarget(1, 1);
  private readonly cover = floatTarget(COVER_SIZE, COVER_SIZE);
  private readonly penumbra = floatTarget(COVER_SIZE, COVER_SIZE);
  private readonly overhead = floatTarget(AMBIENT_SIZE, AMBIENT_SIZE);
  private readonly blurA = floatTarget(AMBIENT_SIZE, AMBIENT_SIZE);
  private readonly tight = floatTarget(AMBIENT_SIZE, AMBIENT_SIZE);
  private readonly wide = floatTarget(AMBIENT_SIZE, AMBIENT_SIZE);

  private readonly light = { value: new THREE.Vector3() };
  private readonly keyLight = TO_KEY.clone().negate();
  private readonly overheadLight = new THREE.Vector3(0, -1, 0);
  private readonly depthMaterial: THREE.RawShaderMaterial;
  private readonly blockMaterial: THREE.RawShaderMaterial;
  private readonly blockHeightMaterial: THREE.RawShaderMaterial;
  private readonly nearMaterial: THREE.RawShaderMaterial;
  private readonly farMaterial: THREE.RawShaderMaterial;
  private readonly contactMaterial: THREE.RawShaderMaterial;
  private readonly photonPass: PointPass;
  private readonly coverPass: ScreenPass;
  private readonly penumbraPass: ScreenPass;
  private readonly keyPass: ScreenPass;
  private readonly blurPass: ScreenPass;
  private readonly mixPass: ScreenPass;
  private readonly dryPass: ScreenPass;
  private readonly camera = new THREE.Camera();
  private grids = { sharp: 1, soft: 1 };
  /** Seconds since anything moved. */
  private quiet = 0;
  /** Seconds that the film is behind, and how much of them it dries. */
  private due = { time: 0, drying: 0 };

  constructor(private readonly renderer: THREE.WebGLRenderer, cores: Cores, pool: Pool) {
    const uRegion = { value: this.region };
    const base: Uniforms = { uLight: this.light, uRegion };
    const additive = {
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
    } as const;
    this.depthMaterial = shader({
      vertex: lightVertex, fragment: `${mediumChunk}\n${pocketsChunk}\n${depthFragment}`, defines: { JELLY: 1 }, side: THREE.DoubleSide,
      uniforms: { ...base, ...mediumUniforms }, blocks: [cores.block], ...additive,
    });
    this.blockMaterial = shader({ vertex: lightVertex, fragment: blockFragment, side: THREE.DoubleSide, uniforms: base, ...additive });
    // The projection onto the ground mirrors winding: BackSide keeps the faces turned to the light.
    this.nearMaterial = shader({
      vertex: lightVertex, fragment: surfaceFragment, defines: { JELLY: 1 }, uniforms: base, side: THREE.BackSide,
    });
    this.farMaterial = shader({
      vertex: lightVertex, fragment: surfaceFragment, defines: { JELLY: 1 }, uniforms: base, side: THREE.FrontSide,
      depthFunc: THREE.GreaterDepth,
    });
    this.blockHeightMaterial = shader({
      vertex: lightVertex, fragment: blockHeightFragment, uniforms: base, side: THREE.DoubleSide, depthFunc: THREE.GreaterDepth,
    });
    this.contactMaterial = shader({
      vertex: lightVertex, fragment: `${mediumChunk}\n${contactFragment}`, defines: { JELLY: 1 }, side: THREE.DoubleSide,
      uniforms: {
        uLight: { value: this.overheadLight },
        uRegion: { value: new THREE.Vector3(0, 0, WET_HALF) },
        ...mediumUniforms,
      },
      ...additive, blendEquation: THREE.MaxEquation,
    });
    this.photonPass = new PointPass(shader({
      vertex: photonVertex, fragment: photonFragment, ...additive,
      uniforms: {
        ...base,
        uDepth: { value: this.depth.texture }, uNear: { value: this.near.texture }, uFar: { value: this.far.texture },
        uGrid: { value: 1 }, uScattered: { value: false }, uShrink: { value: 1 }, uMapSize: { value: 1 },
      },
    }));
    const uDepth = { value: this.depth.texture }, uFar = { value: this.far.texture };
    this.coverPass = new ScreenPass(coverFragment, {
      uDepth, uFiner: { value: null }, uFirst: { value: true }, uBlock: { value: 1 },
    });
    this.penumbraPass = new ScreenPass(`${shadowChunk}\n${penumbraFragment}`, {
      uRegion, uCover: { value: this.cover.texture }, uTop: { value: 0 },
    }, { COVER_SIZE });
    this.keyPass = new ScreenPass(`${shadowChunk}\n${keyFragment}`, {
      uRegion, uDepth, uFar, uPhotons: { value: this.photons.texture }, uSoftPhotons: { value: this.softPhotons.texture },
      uPenumbra: { value: this.penumbra.texture },
    }, { COVER_SIZE });
    this.blurPass = new ScreenPass(ambientFragment, {
      uSource: { value: null }, uStep: { value: new THREE.Vector2() }, uFirst: { value: false },
    });
    this.mixPass = new ScreenPass(ambientMixFragment, {
      uTight: { value: this.tight.texture }, uWide: { value: this.wide.texture },
    });
    this.dryPass = new ScreenPass(`${opticsChunk}\n${dryFragment}`, { ...pool.uniforms, uFilm: { value: null }, uCreep: { value: 0 }, uDried: { value: 0 } });
    this.clearWet();
  }

  setDetail({ map, photons, softPhotons }: LightDetail): void {
    for (const target of [this.depth, this.near, this.far, this.key, this.photons]) target.setSize(map, map);
    this.softPhotons.setSize(SOFT_SIZE, SOFT_SIZE);
    this.finerCover.setSize(map / FIRST_BLOCK, map / FIRST_BLOCK);
    this.photonPass.uniforms.uMapSize!.value = map;
    this.grids = { sharp: photons, soft: softPhotons };
  }

  clearWet(): void {
    clear(this.renderer, this.wet, 0);
    clear(this.renderer, this.wetBefore, 0);
  }

  /**
   * Lets the film dry for as long as it takes when nothing moves, now and then. Returns whether it has changed.
   * Call `cast` first when something has moved.
   */
  dry(jelly: THREE.Scene, moved: boolean, dt: number, drying: number): boolean {
    this.quiet = moved ? 0 : this.quiet + dt;
    if (this.quiet > DRYING_SECONDS) return false;
    this.due.time += dt;
    this.due.drying += drying;
    if (!moved && this.due.time < FILM_INTERVAL) return false;
    const steps = Math.max(1, Math.ceil(this.due.time / FILM_STEP - 0.01));
    const { uFilm, uCreep, uDried } = this.dryPass.uniforms;
    uCreep!.value = 1 - Math.exp((-CREEP_RATE * this.due.time) / steps);
    uDried!.value = this.due.drying / steps / DRYING_SECONDS;
    for (let i = 0; i < steps; i++) {
      [this.wet, this.wetBefore] = [this.wetBefore, this.wet];
      uFilm!.value = this.wetBefore.texture;
      this.dryPass.draw(this.renderer, this.wet);
    }
    this.drawScene(jelly, this.contactMaterial);
    this.due = { time: 0, drying: 0 };
    return true;
  }

  /** Nothing that casts a shadow is higher than `top`. */
  cast(jelly: THREE.Scene, tools: THREE.Scene, bounds: Bounds, top: number): void {
    this.fit(bounds);
    this.light.value.copy(this.keyLight);
    this.drawInto(this.depth, 0, 1, [[jelly, this.depthMaterial], [tools, this.blockMaterial]]);
    this.drawInto(this.near, 0, 1, [[jelly, this.nearMaterial]]);
    this.drawInto(this.far, -1, 0, [[jelly, this.farMaterial], [tools, this.blockHeightMaterial]]);
    this.throwPhotons(this.photons, this.grids.sharp, false);
    this.throwPhotons(this.softPhotons, this.grids.soft, true);
    this.findCover(this.finerCover, true, FIRST_BLOCK);
    this.findCover(this.cover, false, this.finerCover.width / COVER_SIZE);
    this.penumbraPass.uniforms.uTop!.value = top;
    this.penumbraPass.draw(this.renderer, this.penumbra);
    this.keyPass.draw(this.renderer, this.key);

    this.light.value.copy(this.overheadLight);
    this.drawInto(this.overhead, 0, 1, [[jelly, this.depthMaterial], [tools, this.blockMaterial]]);
    this.blur(this.overhead, this.tight, TIGHT_BLUR, true);
    this.blur(this.tight, this.wide, WIDE_BLUR, false);
    this.mixPass.draw(this.renderer, this.ambient);
  }

  private findCover(target: THREE.WebGLRenderTarget, first: boolean, block: number): void {
    const { uFiner, uFirst, uBlock } = this.coverPass.uniforms;
    uFiner!.value = first ? null : this.finerCover.texture;
    uFirst!.value = first;
    uBlock!.value = block;
    this.coverPass.draw(this.renderer, target);
  }

  private throwPhotons(target: THREE.WebGLRenderTarget, grid: number, scattered: boolean): void {
    const { uGrid, uScattered, uShrink } = this.photonPass.uniforms;
    uGrid!.value = grid;
    uScattered!.value = scattered;
    uShrink!.value = this.photons.width / target.width;
    this.photonPass.setCount(grid ** 2);
    clear(this.renderer, target, 0);
    this.photonPass.draw(this.renderer);
  }

  private fit({ min, max }: Bounds): void {
    const lean = Math.max(max.y, 0);
    const shiftX = (-TO_KEY.x / TO_KEY.y) * lean;
    const shiftZ = (-TO_KEY.z / TO_KEY.y) * lean;
    const x0 = Math.min(min.x, min.x + shiftX), x1 = Math.max(max.x, max.x + shiftX);
    const z0 = Math.min(min.z, min.z + shiftZ), z1 = Math.max(max.z, max.z + shiftZ);
    const needed = Math.max(MIN_HALF, Math.max(x1 - x0, z1 - z0) / 2 + 0.9);
    const half = needed > this.region.z || needed < this.region.z - 0.75 ? Math.ceil(needed * 2) / 2 : this.region.z;
    this.region.set(Math.round((x0 + x1) * 2) / 4, Math.round((z0 + z1) * 2) / 4, Math.min(half, 9));
  }

  private drawInto(target: THREE.WebGLRenderTarget, alpha: number, depth: number, draws: [THREE.Scene, THREE.Material][]): void {
    clear(this.renderer, target, alpha, depth);
    for (const [scene, material] of draws) this.drawScene(scene, material);
  }

  private drawScene(scene: THREE.Scene, material: THREE.Material): void {
    scene.overrideMaterial = material;
    this.renderer.render(scene, this.camera);
    scene.overrideMaterial = null;
  }

  private blur(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, sigma: number, first: boolean): void {
    const { uSource, uStep, uFirst } = this.blurPass.uniforms;
    const step = sigma / 3.46 / (2 * this.region.z);
    uSource!.value = from.texture;
    uStep!.value.set(step, 0);
    uFirst!.value = first;
    this.blurPass.draw(this.renderer, this.blurA);
    uSource!.value = this.blurA.texture;
    uStep!.value.set(0, step);
    uFirst!.value = false;
    this.blurPass.draw(this.renderer, to);
  }

  dispose(): void {
    for (const target of [this.depth, this.near, this.far, this.key, this.ambient, this.wet, this.wetBefore, this.photons, this.softPhotons, this.finerCover, this.cover, this.penumbra, this.overhead, this.blurA, this.tight, this.wide]) target.dispose();
    for (const material of [this.depthMaterial, this.blockMaterial, this.nearMaterial, this.farMaterial, this.blockHeightMaterial, this.contactMaterial]) material.dispose();
    for (const pass of [this.photonPass, this.coverPass, this.penumbraPass, this.keyPass, this.blurPass, this.mixPass, this.dryPass]) pass.dispose();
  }
}
