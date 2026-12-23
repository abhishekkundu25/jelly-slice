import * as THREE from "three";
import type { Vec3 } from "../core/types";
import { shader, type Uniforms } from "./passes";
import stoneVertex from "./shaders/timestone.vert.glsl?raw";
import stoneFragment from "./shaders/timestone.frag.glsl?raw";
import moteVertex from "./shaders/mote.vert.glsl?raw";
import moteFragment from "./shaders/mote.frag.glsl?raw";

/** The time stone, which floats at the pointer inside its rings of light. */
export interface StoneVisual {
  position: Vec3;
  /** Angle of the rings in radians. Goes backwards while time does. */
  turn: number;
  /** 0 = asleep, 1 = time runs backwards at full power. */
  power: number;
}

const MOTES = 230;
const MOTE_SEGMENTS = 7;
/** How far the rings and their glow reach, asleep and at full power. */
const SMALL = 0.4, LARGE = 0.86;

/** Premultiplied light over the picture. Covered pixels lose their alpha, which keeps them out of the lens blur. */
const OVER = {
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  depthTest: false,
  depthWrite: false,
} as const;

export class TimeStone {
  visual: StoneVisual | null = null;
  private readonly center = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private readonly stoneUniforms: Uniforms;
  private readonly moteUniforms: Uniforms;
  private readonly stone: THREE.Mesh;
  private readonly motes: THREE.Mesh;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();

  constructor(private readonly shared: Uniforms) {
    this.stoneUniforms = {
      ...shared,
      uCenter: { value: this.center }, uFacing: { value: new THREE.Matrix3() }, uExtent: { value: 1 },
      uPixel: { value: 0 }, uTurn: { value: 0 }, uPower: { value: 0 },
    };
    this.moteUniforms = { ...shared, uGoal: { value: this.goal }, uPhase: { value: 0 }, uPower: { value: 0 } };
    const square = new THREE.BufferGeometry();
    square.setIndex([0, 1, 3, 0, 3, 2]);
    this.stone = new THREE.Mesh(square, shader({ vertex: stoneVertex, fragment: stoneFragment, uniforms: this.stoneUniforms, side: THREE.DoubleSide, ...OVER }));
    const ribbons = new THREE.BufferGeometry();
    ribbons.setDrawRange(0, MOTES * MOTE_SEGMENTS * 6);
    this.motes = new THREE.Mesh(ribbons, shader({
      vertex: moteVertex, fragment: moteFragment, uniforms: this.moteUniforms, defines: { SEGMENTS: MOTE_SEGMENTS }, side: THREE.DoubleSide, ...OVER,
    }));
    for (const mesh of [this.motes, this.stone]) {
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
    this.motes.renderOrder = -1;
  }

  get power(): number {
    return this.visual?.power ?? 0;
  }

  /** Green light that the stone throws on its surroundings. */
  glow(color: THREE.Color): THREE.Color {
    return color.setRGB(0.06, 1, 0.38).multiplyScalar(this.visual ? 0.02 + 0.75 * this.power : 0);
  }

  draw(renderer: THREE.WebGLRenderer, picture: THREE.WebGLRenderTarget, jelly: THREE.Vector3): void {
    const { visual } = this;
    if (!visual) return;
    const { turn, power } = visual;
    renderer.setRenderTarget(picture);
    this.motes.visible = power > 0.01;
    this.goal.copy(jelly);
    this.moteUniforms.uPhase!.value = -turn * 0.055;
    this.moteUniforms.uPower!.value = power;
    const { uEye, uRayY } = this.shared;
    this.center.set(...visual.position);
    const towards = new THREE.Vector3().copy(uEye!.value).sub(this.center).normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(towards).normalize();
    const up = new THREE.Vector3().crossVectors(towards, right);
    this.stoneUniforms.uFacing!.value.set(right.x, up.x, towards.x, right.y, up.y, towards.y, right.z, up.z, towards.z);
    this.stoneUniforms.uExtent!.value = THREE.MathUtils.lerp(SMALL, LARGE, power);
    this.stoneUniforms.uPixel!.value = 2 * uRayY!.value.length() / picture.height;
    this.stoneUniforms.uTurn!.value = turn;
    this.stoneUniforms.uPower!.value = power;
    renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    for (const mesh of [this.stone, this.motes]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
  }
}
