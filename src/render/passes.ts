import * as THREE from "three";
import codeChunk from "./shaders/code.glsl?raw";
import common from "./shaders/common.glsl?raw";
import fullscreenVertex from "./shaders/fullscreen.vert.glsl?raw";
import { MOST_CORES, MOST_MOULDS } from "./cores";
import { MEDIA, PATTERNS } from "./flavours";
import { patternBlock } from "./media";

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
    defines: { MEDIA: MEDIA.length, PATTERNS: PATTERNS.length, CORES: MOST_CORES, MOULDS_IN_USE: MOST_MOULDS, ...defines },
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

export function screenShader(fragment: string, uniforms: Uniforms, defines: Record<string, number | string> = {}, blocks: readonly THREE.UniformsGroup[] = []): THREE.RawShaderMaterial {
  return shader({ vertex: fullscreenVertex, fragment, uniforms, defines, blocks, depthTest: false, depthWrite: false });
}

/** Draws a full-screen triangle. */
export class ScreenPass {
  readonly material: THREE.RawShaderMaterial;
  private readonly scene = new THREE.Scene();
  private readonly mesh: THREE.Mesh;

  constructor(fragment: string, readonly uniforms: Uniforms, defines: Record<string, number | string> = {}, blocks: readonly THREE.UniformsGroup[] = []) {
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

/** Whether anything can be drawn with more than 8 bits, or all would be black. A few old phones have WebGL 2 without that. */
export function drawsFloats(renderer: THREE.WebGLRenderer): boolean {
  const context = renderer.getContext();
  return ["EXT_color_buffer_float", "EXT_color_buffer_half_float"].some((name) => context.getExtension(name));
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
