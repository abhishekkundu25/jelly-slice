import * as THREE from "three";
import { ScreenPass, type Uniforms } from "./passes";
import cubeFace from "./shaders/cubeface.glsl?raw";

/** Draws all six sides of a room that is only ever mirrored. It is empty until `draw`, which a lost GPU makes necessary again. */
export class BakedCube {
  readonly target: THREE.WebGLCubeRenderTarget;
  private readonly pass: ScreenPass;

  constructor(size: number, fragment: string) {
    this.target = new THREE.WebGLCubeRenderTarget(size, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.pass = new ScreenPass(`${cubeFace}\n${fragment}`, { uFace: { value: 0 } } satisfies Uniforms);
  }

  draw(renderer: THREE.WebGLRenderer): void {
    for (let face = 0; face < 6; face++) {
      this.pass.uniforms.uFace!.value = face;
      this.pass.draw(renderer, this.target, null, face);
    }
  }

  dispose(): void {
    this.target.dispose();
    this.pass.dispose();
  }
}
