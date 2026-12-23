import * as THREE from "three";
import { ScreenPass, type Uniforms } from "./passes";
import cubeFace from "./shaders/cubeface.glsl?raw";
import environmentFragment from "./shaders/environment.frag.glsl?raw";
import softenFragment from "./shaders/soften.frag.glsl?raw";
import stoneFragment from "./shaders/stone.frag.glsl?raw";

/** Unit vector from the table towards the key light. The window in the room is drawn around it. */
export const TO_KEY = new THREE.Vector3(-0.56, 0.64, -0.6).normalize();

export function bakeCube(renderer: THREE.WebGLRenderer, size: number, fragment: string, uniforms: Uniforms): THREE.WebGLCubeRenderTarget {
  const cube = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const pass = new ScreenPass(`${cubeFace}\n${fragment}`, { uFace: { value: 0 }, ...uniforms });
  for (let face = 0; face < 6; face++) {
    pass.uniforms.uFace!.value = face;
    pass.draw(renderer, cube, null, face);
  }
  pass.dispose();
  return cube;
}

export interface Room {
  /** Sharp room with full-strength windows, for wet reflections. */
  readonly cube: THREE.WebGLCubeRenderTarget;
  /** The same room as a honed surface reflects it. */
  readonly soft: THREE.WebGLCubeRenderTarget;
  /** Prefiltered room whose window strength matches the key light, for the tools. */
  readonly prefiltered: THREE.WebGLRenderTarget;
}

export function createRoom(renderer: THREE.WebGLRenderer): Room {
  const room = (size: number, window: number, tableBelow: boolean) =>
    bakeCube(renderer, size, environmentFragment, { uToKey: { value: TO_KEY }, uWindow: { value: window }, uTableBelow: { value: tableBelow } });
  const cube = room(1024, 30, false);
  const dim = room(256, 9, true);
  const soft = bakeCube(renderer, 64, softenFragment, { uSource: { value: dim.texture } });
  const pmrem = new THREE.PMREMGenerator(renderer);
  const prefiltered = pmrem.fromCubemap(dim.texture);
  pmrem.dispose();
  dim.dispose();
  return { cube, soft, prefiltered };
}

export function bakeStone(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(2048, 2048, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: 8,
  });
  const pass = new ScreenPass(stoneFragment, {});
  pass.draw(renderer, target);
  pass.dispose();
  return target;
}
