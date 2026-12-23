import * as THREE from "three";
import type { Vec3 } from "../core/types";
import { Grinder } from "./grinder";

export type ToolVisual =
  | { type: "none" }
  | { type: "hammer"; position: Vec3; swing: number }
  | { type: "spatula"; position: Vec3; yaw: number };

const UP = new THREE.Vector3(0, 1, 0);

function woodTexture(light: string, dark: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1024;
  const context = canvas.getContext("2d")!;
  context.fillStyle = light;
  context.fillRect(0, 0, 256, 1024);
  context.strokeStyle = dark;
  for (let i = 0; i < 150; i++) {
    const x = Math.random() * 256;
    const bend = 10 * (Math.random() - 0.5);
    context.globalAlpha = 0.05 + 0.16 * Math.random();
    context.lineWidth = 0.6 + 2.4 * Math.random();
    context.beginPath();
    context.moveTo(x, -10);
    context.bezierCurveTo(x + bend, 340, x - bend, 680, x + bend * 0.5, 1034);
    context.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function brushedTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#a6a6a6";
  context.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2600; i++) {
    const shade = 110 + 130 * Math.random();
    context.fillStyle = `rgba(${shade},${shade},${shade},0.22)`;
    context.fillRect(Math.random() * 512, 0, 0.6 + Math.random(), 512);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** Tapered bar with rounded cross-section, along +y from 0 to `length`. */
function grip(length: number, width: number, depth: number, swell: number): THREE.BufferGeometry {
  const geometry = new THREE.CapsuleGeometry(0.5, 1, 14, 32, 24);
  const p = geometry.attributes.position!;
  for (let i = 0; i < p.count; i++) {
    const t = (p.getY(i) + 1) / 2;
    const cap = Math.min(1, Math.min(t, 1 - t) * 11);
    const x = p.getX(i), z = p.getZ(i);
    const r = Math.hypot(x, z) || 1;
    const round = Math.sqrt(1 - (1 - cap) ** 2);
    const shape = round * (1 + swell * Math.sin(Math.PI * t) - 0.12 * t);
    p.setXYZ(i, (x / r) * 0.5 * width * shape * (r > 1e-3 ? 1 : 0), t * length, (z / r) * 0.5 * depth * shape * (r > 1e-3 ? 1 : 0));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function plateGeometry(): THREE.BufferGeometry {
  const w = 0.42, l = 0.62, r = 0.12;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, l);
  shape.lineTo(w - r, l);
  shape.quadraticCurveTo(w, l, w, l - r);
  shape.lineTo(w * 0.86, -l + 0.2);
  shape.quadraticCurveTo(w * 0.8, -l, 0.14, -l - 0.05);
  shape.lineTo(-0.14, -l - 0.05);
  shape.quadraticCurveTo(-w * 0.8, -l, -w * 0.86, -l + 0.2);
  shape.lineTo(-w, l - r);
  shape.quadraticCurveTo(-w, l, -w + r, l);
  for (const x of [-0.17, 0, 0.17]) {
    const slot = new THREE.Path();
    slot.absarc(x, 0.3, 0.032, 0, Math.PI, false);
    slot.absarc(x, -0.25, 0.032, Math.PI, 2 * Math.PI, false);
    shape.holes.push(slot);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 16 });
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.attributes.position!;
  const normal = geometry.attributes.normal!;
  // Slightly dished, so that it mirrors a gradient and not one flat tone.
  for (let i = 0; i < normal.count; i++) {
    if (normal.getY(i) < 0.9) continue;
    const dished = new THREE.Vector3(position.getX(i) * -0.5, 1, position.getZ(i) * -0.45).normalize();
    normal.setXYZ(i, dished.x, dished.y, dished.z);
  }
  return geometry;
}

export class Tools {
  readonly scene = new THREE.Scene();
  readonly grinder = new Grinder();
  /** The small lights of table.glsl, for the things in this scene. */
  readonly lights = [new THREE.PointLight(0, 0), new THREE.PointLight(0, 0)] as const;
  private readonly hammer = new THREE.Group();
  private readonly spatula = new THREE.Group();
  private readonly textures: THREE.Texture[] = [];

  constructor(environment: THREE.Texture) {
    this.scene.environment = environment;
    const beech = woodTexture("#d3a772", "#7d4d22");
    const walnut = woodTexture("#4a2e1d", "#170b05");
    const brushed = brushedTexture();
    this.textures.push(beech, walnut, brushed);
    const polished = new THREE.MeshPhysicalMaterial({ color: 0xf0f3f5, map: brushed, metalness: 1, roughness: 0.24 });
    const steel = new THREE.MeshPhysicalMaterial({ color: 0xcfd1d3, metalness: 1, roughness: 0.24 });
    const dark = new THREE.MeshPhysicalMaterial({ map: walnut, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 });
    const pale = new THREE.MeshPhysicalMaterial({ map: beech, roughness: 0.55, clearcoat: 0.12, clearcoatRoughness: 0.4 });
    const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D) => {
      const object = new THREE.Mesh(geometry, material);
      parent.add(object);
      return object;
    };

    const head = new THREE.LatheGeometry([[0, 0], [0.33, 0], [0.365, 0.015], [0.38, 0.05], [0.395, 0.45], [0.38, 0.85], [0.365, 0.885], [0.33, 0.9], [0, 0.9]].map(([x, y]) => new THREE.Vector2(x, y)), 56);
    mesh(head, pale, this.hammer);
    mesh(grip(3.4, 0.2, 0.16, 0.15).rotateX(Math.PI / 2).translate(0, 0.45, -0.46), pale, this.hammer);

    mesh(plateGeometry(), polished, this.spatula);
    const neck = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.012, 0.55), new THREE.Vector3(0, 0.03, 0.8), new THREE.Vector3(0, 0.3, 1.08), new THREE.Vector3(0, 0.75, 1.5)]);
    mesh(new THREE.TubeGeometry(neck, 32, 0.035, 12), steel, this.spatula);
    mesh(grip(1.9, 0.2, 0.15, 0.12).rotateX(0.82).translate(0, 0.7, 1.45), dark, this.spatula);
    this.scene.add(this.hammer, this.spatula, this.grinder.group, ...this.lights);
    this.set({ type: "none" });
  }

  /** Whether anything of the scene shows. */
  get present(): boolean {
    return this.scene.children.some((object) => object.visible && object instanceof THREE.Group);
  }

  /** Where the things that show are. */
  *boxes(): Iterable<THREE.Box3> {
    for (const group of [this.hammer, this.spatula, this.grinder.group])
      if (group.visible) yield new THREE.Box3().setFromObject(group);
  }

  get inHand(): boolean {
    return [this.hammer, this.spatula].some((group) => group.visible);
  }

  set(tool: ToolVisual): void {
    this.hammer.visible = tool.type === "hammer";
    this.spatula.visible = tool.type === "spatula";
    if (tool.type === "hammer") {
      const lift = 1 - tool.swing;
      this.hammer.rotation.order = "YXZ";
      this.hammer.rotation.set(-0.95 * lift, 0.65, 0);
      this.hammer.position.set(...tool.position).addScaledVector(UP, 0.75 * lift);
    } else if (tool.type === "spatula") {
      this.spatula.position.set(...tool.position);
      this.spatula.rotation.y = tool.yaw;
    }
  }

  /** Only to have every material drawn once. */
  showAll(): void {
    for (const group of [this.hammer, this.spatula]) group.visible = true;
  }

  dispose(): void {
    this.grinder.dispose();
    this.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      (object.material as THREE.Material).dispose();
    });
    for (const texture of this.textures) texture.dispose();
  }
}
