import * as THREE from "three";
import codeChunk from "./shaders/code.glsl?raw";
import common from "./shaders/common.glsl?raw";
import fullscreenVertex from "./shaders/fullscreen.vert.glsl?raw";
import { MOST_CORES, MOST_MOULDS } from "./cores";
import { LIQUIDS, MEDIA, PATTERNS } from "./flavours";
import { patternBlock } from "./media";

/** Number of small lights in table.glsl. */
const GLOWS = 2;

export type Uniforms = Record<string, THREE.IUniform>;

interface ShaderOptions extends Omit<THREE.ShaderMaterialParameters, "vertexShader" | "fragmentShader" | "uniforms"> {
  vertex: string;
  fragment: string;
  uniforms: Uniforms;
  /** Blocks of uniforms, besides that of the patterns. Those that the shader does not name are left out. */
  blocks?: readonly THREE.UniformsGroup[];
}

export function shader({ vertex, fragment, uniforms, defines, blocks = [], ...rest }: ShaderOptions): THREE.RawShaderMaterial {
  const material = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: `${codeChunk}\n${vertex}`,
    fragmentShader: `${common}\n${codeChunk}\n${fragment}`,
    uniforms,
    defines: { MEDIA: MEDIA.length, FIRST_LIQUID: MEDIA.length - LIQUIDS.length, PATTERNS: PATTERNS.length, CORES: MOST_CORES, MOULDS_IN_USE: MOST_MOULDS, GLOWS, ...defines },
    blending: THREE.NoBlending,
    ...rest,
  });
  material.uniformsGroups = [patternBlock, ...blocks].filter(({ name }) => fragment.includes(`uniform ${name} `));
  return material;
}

const screenCamera = new THREE.Camera();

function attributeless(count: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setDrawRange(0, count);
  return geometry;
}

/** A triangle that covers the screen, for a shader with fullscreen.vert.glsl. */
export function screenMesh(material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(attributeless(3), material);
  mesh.frustumCulled = false;
  return mesh;
}

export function screenShader(fragment: string, uniforms: Uniforms, defines: Record<string, number> = {}, blocks: readonly THREE.UniformsGroup[] = []): THREE.RawShaderMaterial {
  return shader({ vertex: fullscreenVertex, fragment, uniforms, defines, blocks, depthTest: false, depthWrite: false });
}

/** Draws a full-screen triangle. */
export class ScreenPass {
  readonly material: THREE.RawShaderMaterial;
  private readonly scene = new THREE.Scene();
  private readonly mesh: THREE.Mesh;

  constructor(fragment: string, readonly uniforms: Uniforms, defines: Record<string, number> = {}, blocks: readonly THREE.UniformsGroup[] = []) {
    this.material = screenShader(fragment, uniforms, defines, blocks);
    this.mesh = screenMesh(this.material);
    this.scene.add(this.mesh);
  }

  /** With an area, given in pixels from the lower left, the rest of the target stays as it is. */
  draw(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, area: THREE.Vector4 | null = null, face = 0): void {
    if (area) scissor(renderer, target, area);
    renderer.setRenderTarget(target, face);
    renderer.render(this.scene, screenCamera);
    if (area) scissor(renderer, target, null);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}

function scissor(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null, area: THREE.Vector4 | null): void {
  if (target) {
    target.scissorTest = area !== null;
    if (area) target.scissor.copy(area);
  } else {
    renderer.setScissorTest(area !== null);
    if (area) renderer.setScissor(area);
  }
}

/** Draws points whose place is computed from gl_VertexID. */
export class PointPass {
  private readonly scene = new THREE.Scene();
  private readonly geometry = attributeless(0);

  constructor(readonly material: THREE.RawShaderMaterial) {
    const points = new THREE.Points(this.geometry, material);
    points.frustumCulled = false;
    this.scene.add(points);
  }

  get uniforms(): Uniforms {
    return this.material.uniforms;
  }

  setCount(count: number): void {
    this.geometry.setDrawRange(0, count);
  }

  draw(renderer: THREE.WebGLRenderer): void {
    renderer.render(this.scene, screenCamera);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Draws a number of points for each tile in a list, with a vertex shader that reads the tile from `aTile`. */
export class TilePass {
  private readonly scene = new THREE.Scene();
  private readonly geometry = new THREE.InstancedBufferGeometry();

  constructor(tiles: THREE.InstancedBufferAttribute, readonly material: THREE.RawShaderMaterial, points: number) {
    this.geometry.setAttribute("aTile", tiles);
    this.geometry.setDrawRange(0, points);
    const object = new THREE.Points(this.geometry, material);
    object.frustumCulled = false;
    this.scene.add(object);
  }

  /** Draws the first `count` tiles into a target that is empty before. */
  draw(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, count: number): void {
    this.geometry.instanceCount = count;
    clear(renderer, target, 0);
    renderer.render(this.scene, screenCamera);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

export function floatTarget(width: number, height: number, options: THREE.RenderTargetOptions = {}): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    generateMipmaps: false,
    ...options,
  });
}

export function clear(
  renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget, alpha: number, depth = 1,
): void {
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, alpha);
  renderer.state.buffers.depth.setClear(depth);
  renderer.clear(true, target.depthBuffer, false);
  renderer.state.buffers.depth.setClear(1);
}
