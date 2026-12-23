import * as THREE from "three";
import { ScreenPass, type Uniforms } from "./passes";
import cubeFace from "./shaders/cubeface.glsl?raw";

/** Draws all six sides of a room that is only ever mirrored. */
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
