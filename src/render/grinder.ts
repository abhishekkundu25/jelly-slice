import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries, mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";
import { GRINDER } from "../core/grinder";
import type { Vec3 } from "../core/types";

export interface GrinderVisual {
  /** Middle of its foot, see GRINDER in core. */
  position: Vec3;
  /** Angle of the rollers in radians. */
  turn: number;
  /** 0 to 1, how hard it is working. It shakes. */
  load: number;
  /** 0 = gone, 1 = in place. */
  presence: number;
}

const { mouth, throat, rollers, body, chute } = GRINDER;
/** Highest point, the rolled rim of the funnel. */
const HEIGHT = mouth.y + 0.05;
const SHEET = 0.03;
const BODY_CORNER = 0.2;
const ROLLER_LENGTH = 2 * throat.half - 0.06;

/** One level of a rounded square shell. `shade` darkens places that little light reaches. */
interface Level {
  half: number;
  corner: number;
  y: number;
  shade?: number;
}

interface Opening {
  halfWidth: number;
  low: number;
  high: number;
}

/** Outline of a rounded square, counter-clockwise seen from above, starting in the middle of the +z side. */
function outline(half: number, corner: number, stops: readonly number[]): THREE.Vector2[] {
  const ARC = 10;
  const flat = half - corner;
  const side = stops.map((s) => THREE.MathUtils.clamp(s, -1, 1) * flat);
  const points: THREE.Vector2[] = [];
  for (let quarter = 0; quarter < 4; quarter++) {
    const a = (quarter * Math.PI) / 2;
    const turned = (x: number, z: number) => points.push(new THREE.Vector2(x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)));
    for (const x of side) turned(x, half);
    for (let i = 1; i < ARC; i++) {
      const b = (i / ARC) * (Math.PI / 2);
      turned(flat + corner * Math.sin(b), flat + corner * Math.cos(b));
    }
  }
  return points;
}

/**
 * Skin stretched over rounded squares, from the first level to the last. Seen from outside when they go up.
 * `bow` bends the normals of the flat sides outwards, because real sheet is never flat and would not mirror as one tone.
 */
function shell(levels: readonly Level[], { opening, bow = 0 }: { opening?: Opening; bow?: number } = {}): THREE.BufferGeometry {
  const w = opening ? opening.halfWidth / (levels[0]!.half - levels[0]!.corner) : 0.5;
  const stops = [-1, -w, 0, w, 1];
  const positions: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  let around = 0;
  for (const { half, corner, y, shade = 1 } of levels) {
    const ring = outline(half, corner, stops);
    around = ring.length;
    for (const p of ring) {
      positions.push(p.x, y, p.y);
      colors.push(shade, shade, shade);
      uvs.push(Math.abs(p.x) > Math.abs(p.y) ? p.y : p.x, y);
    }
  }
  for (let level = 0; level + 1 < levels.length; level++) {
    for (let i = 0; i < around; i++) {
      if (opening && (i === 1 || i === 2) && levels[level]!.y >= opening.low - 1e-6 && levels[level + 1]!.y <= opening.high + 1e-6) continue;
      const a = level * around + i, b = level * around + ((i + 1) % around);
      indices.push(a, b, b + around, a, b + around, a + around);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  if (bow === 0) return geometry;
  const { position, normal } = geometry.attributes as { position: THREE.BufferAttribute; normal: THREE.BufferAttribute };
  for (let i = 0; i < position.count; i++) {
    const n = new THREE.Vector3().fromBufferAttribute(normal, i);
    if (Math.abs(n.x) > Math.abs(n.z)) n.z += bow * position.getZ(i);
    else n.x += bow * position.getX(i);
    n.y += bow * 0.4 * (position.getY(i) - levels[0]!.y);
    n.normalize().toArray(normal.array, 3 * i);
  }
  return geometry;
}

/** Levels that round an edge at height `y`, over a radius `r`, between two shells. */
function rounded(half: number, corner: number, y: number, r: number, up: boolean): Level[] {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (i / 5) * (Math.PI / 2);
    const inset = r * (1 - (up ? Math.cos(a) : Math.sin(a)));
    return { half: half - inset, corner: Math.max(corner - inset, 0.01), y: up ? y - r + r * Math.sin(a) : y + r - r * Math.cos(a) };
  });
}

/** A tube that follows a rounded square. */
function rim(half: number, corner: number, y: number, thickness: number): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(outline(half, corner, [-1, -0.5, 0, 0.5, 1]).map((p) => new THREE.Vector3(p.x, y, p.y)), true, "centripetal");
  return new THREE.TubeGeometry(curve, 240, thickness, 14, true);
}

/** Toothed discs side by side on an axle along z, each a little turned against the one before. The teeth lean clockwise for 1. */
function rollerGeometry(direction: 1 | -1): THREE.BufferGeometry {
  const TEETH = 11, DISCS = 5;
  const outer = rollers.radius, root = rollers.radius * 0.74;
  const width = ROLLER_LENGTH / DISCS;
  const shape = new THREE.Shape();
  for (let t = 0; t < TEETH; t++) {
    const at = (part: number, r: number) => {
      const a = direction * ((t + part) / TEETH) * 2 * Math.PI;
      return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);
    };
    // The bite is steep in front and long and hollow behind.
    const points = [at(0, root), at(0.05, root * 1.05), at(0.13, outer * 0.97), at(0.17, outer), at(0.3, outer * 0.99)];
    for (let i = 1; i <= 7; i++) points.push(at(0.3 + 0.09 * i, root + (outer * 0.99 - root) * (1 - i / 7) ** 1.7));
    points.forEach((p, i) => (t === 0 && i === 0 ? shape.moveTo(p.x, p.y) : shape.lineTo(p.x, p.y)));
  }
  shape.closePath();
  const bevel = 0.014;
  const disc = new THREE.ExtrudeGeometry(shape, { depth: width - 0.03 - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2, steps: 1 });
  const discs = Array.from({ length: DISCS }, (_, i) =>
    disc.clone().rotateZ((direction * i * 2 * Math.PI) / TEETH / 3).translate(0, 0, -ROLLER_LENGTH / 2 + i * width + 0.015 + bevel));
  const axle = new THREE.CylinderGeometry(root * 0.86, root * 0.86, ROLLER_LENGTH, 40).rotateX(Math.PI / 2).toNonIndexed();
  const merged = toCreasedNormals(mergeGeometries([...discs, axle])!, 0.6);
  disc.dispose();
  const { position } = merged.attributes as { position: THREE.BufferAttribute };
  const shades = Array.from({ length: position.count }, (_, i) =>
    THREE.MathUtils.lerp(0.1, 1, THREE.MathUtils.smoothstep(Math.hypot(position.getX(i), position.getY(i)), root * 0.86, outer)));
  merged.setAttribute("color", new THREE.Float32BufferAttribute(shades.flatMap((s) => [s, s, s]), 3));
  return merged;
}

/** Rounded rectangle with a rounded hole, for the frame of the chute and the badge. */
function plate(halfWidth: number, halfHeight: number, radius: number, border: number, depth: number, bevel: number): THREE.BufferGeometry {
  const trace = <T extends THREE.Path>(path: T, w: number, h: number, r: number): T => {
    path.moveTo(-w + r, -h);
    path.lineTo(w - r, -h).absarc(w - r, -h + r, r, -Math.PI / 2, 0, false);
    path.lineTo(w, h - r).absarc(w - r, h - r, r, 0, Math.PI / 2, false);
    path.lineTo(-w + r, h).absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false);
    path.lineTo(-w, -h + r).absarc(-w + r, -h + r, r, Math.PI, 1.5 * Math.PI, false);
    return path;
  };
  const shape = trace(new THREE.Shape(), halfWidth, halfHeight, radius);
  if (border > 0) shape.holes.push(trace(new THREE.Path(), halfWidth - border, halfHeight - border, Math.max(radius - border, 0.02)));
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 4, curveSegments: 10 });
}

function badgeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 320;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#5e0b15";
  context.fillRect(0, 0, 1024, 320);
  context.strokeStyle = context.fillStyle = "#f3e2b8";
  context.lineWidth = 6;
  context.beginPath();
  context.roundRect(26, 26, 972, 268, 60);
  context.stroke();
  context.textAlign = "center";
  context.font = "italic 700 138px Georgia, serif";
  context.fillText("Jelly Mill", 512, 176);
  context.font = "600 42px Georgia, serif";
  context.letterSpacing = "10px";
  context.fillText("No. 7  ·  KITCHEN WORKS", 517, 246);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Worn sheet steel: fine scratches along v, broad soft bands and a few dents of tone. */
function spunTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#c4c4c4";
  context.fillRect(0, 0, 512, 512);
  for (const [x, wide, shade] of [[60, 90, 235], [170, 60, 150], [260, 110, 225], [390, 80, 140], [470, 60, 215]] as const) {
    const band = context.createLinearGradient(x - wide, 0, x + wide, 0);
    band.addColorStop(0, `rgba(${shade},${shade},${shade},0)`);
    band.addColorStop(0.5, `rgba(${shade},${shade},${shade},0.55)`);
    band.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    context.fillStyle = band;
    context.fillRect(0, 0, 512, 512);
  }
  for (let i = 0; i < 2200; i++) {
    const shade = 120 + 135 * Math.random();
    context.fillStyle = `rgba(${shade},${shade},${shade},0.2)`;
    context.fillRect(Math.random() * 512, Math.random() * 512 - 200, 0.5 + 0.6 * Math.random(), 200 + 300 * Math.random());
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** An enamelled kitchen grinder. Its working parts have exactly the sizes that physics uses. */
export class Grinder {
  readonly group = new THREE.Group();
  private readonly left: THREE.Group;
  private readonly right: THREE.Group;
  private readonly crank = new THREE.Group();
  private readonly textures: THREE.Texture[] = [];
  private clock = 0;

  constructor() {
    const badge = badgeTexture(), spun = spunTexture();
    this.textures.push(badge, spun);
    const enamel = new THREE.MeshPhysicalMaterial({ color: 0xf0e2c0, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.06, vertexColors: true });
    const steel = new THREE.MeshPhysicalMaterial({ color: 0xd2d5d8, metalness: 1, roughness: 0.27, vertexColors: true, side: THREE.DoubleSide });
    const toothed = new THREE.MeshPhysicalMaterial({ color: 0xa4a9ae, metalness: 1, roughness: 0.4, vertexColors: true });
    const brass = new THREE.MeshPhysicalMaterial({ color: 0xd9a84a, metalness: 1, roughness: 0.2 });
    const inside = new THREE.MeshPhysicalMaterial({ color: 0x4c4e50, metalness: 0.7, roughness: 0.55, vertexColors: true, side: THREE.DoubleSide });
    const red = new THREE.MeshPhysicalMaterial({ map: badge, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const wood = new THREE.MeshPhysicalMaterial({ color: 0x7d1a1f, roughness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.12 });
    const rubber = new THREE.MeshPhysicalMaterial({ color: 0x2b2826, roughness: 0.7 });
    steel.map = steel.roughnessMap = toothed.roughnessMap = spun;
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = this.group) => {
      if ((material as THREE.MeshPhysicalMaterial).vertexColors && !geometry.attributes.color) {
        geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position!.count * 3).fill(1), 3));
      }
      const mesh = new THREE.Mesh(geometry, material);
      parent.add(mesh);
      return mesh;
    };

    // Body: a foot that flares, straight walls with the opening of the chute, and a rounded shoulder.
    const opening = { halfWidth: chute.halfWidth, low: chute.y - chute.halfHeight, high: chute.y + chute.halfHeight };
    add(shell([
      { half: body.half + 0.09, corner: BODY_CORNER + 0.07, y: 0.045, shade: 0.55 },
      { half: body.half + 0.1, corner: BODY_CORNER + 0.08, y: 0.065, shade: 0.75 },
      { half: body.half + 0.1, corner: BODY_CORNER + 0.08, y: 0.1, shade: 0.9 },
      { half: body.half + 0.07, corner: BODY_CORNER + 0.05, y: 0.125 },
      { half: body.half + 0.015, corner: BODY_CORNER + 0.01, y: 0.14 },
    ]), enamel);
    add(shell([
      { half: body.half, corner: BODY_CORNER, y: 0.12, shade: 0.72 },
      { half: body.half, corner: BODY_CORNER, y: opening.low, shade: 0.84 },
      { half: body.half, corner: BODY_CORNER, y: opening.high, shade: 0.9 },
      { half: body.half, corner: BODY_CORNER, y: 0.95, shade: 0.8 },
      ...rounded(body.half, BODY_CORNER, body.top, 0.06, true).map((level) => ({ ...level, shade: 0.68 })),
      { half: throat.half + 0.02, corner: 0.1, y: body.top + 0.004, shade: 0.45 },
    ], { opening, bow: 0.3 }), enamel);
    add(rim(body.half + 0.004, BODY_CORNER, 0.155, 0.017), brass);
    add(rim(body.half + 0.002, BODY_CORNER, body.top - 0.085, 0.013), brass);
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.1, 0.115, 0.06, 32).translate(x * (body.half - 0.1), 0.03, z * (body.half - 0.1)), rubber);
    }

    // Funnel: the inner sheet lies exactly where the jelly slides, the outer one gives it thickness.
    const wall = (t: number): Level => ({
      half: THREE.MathUtils.lerp(throat.half, mouth.half, t),
      corner: THREE.MathUtils.lerp(0.05, 0.12, t),
      y: THREE.MathUtils.lerp(throat.y, mouth.y, t),
      shade: THREE.MathUtils.lerp(0.42, 1, t ** 0.6),
    });
    const steps = Array.from({ length: 9 }, (_, i) => i / 8);
    const inner = steps.map(wall);
    add(shell(inner, { bow: -0.25 }), steel);
    add(shell([{ half: throat.half, corner: 0.05, y: 1.0, shade: 0.06 }, { half: throat.half, corner: 0.05, y: throat.y, shade: 0.34 }]), steel);
    add(shell([
      { half: throat.half + SHEET, corner: 0.08, y: body.top - 0.03, shade: 0.6 },
      ...inner.map((level, i) => ({ ...level, half: level.half + SHEET, corner: level.corner + SHEET, shade: 0.62 + 0.38 * steps[i]! })),
    ], { bow: 0.45 }), steel);
    add(rim(mouth.half + SHEET / 2, 0.135, mouth.y + 0.012, 0.036), steel);
    add(shell([
      { half: throat.half + 0.13, corner: 0.16, y: body.top - 0.005, shade: 0.8 },
      { half: throat.half + 0.13, corner: 0.16, y: body.top + 0.03 },
      { half: throat.half + 0.115, corner: 0.15, y: body.top + 0.045 },
      { half: throat.half + 0.02, corner: 0.08, y: body.top + 0.05 },
    ]), brass);

    add(new THREE.PlaneGeometry(2 * throat.half + 0.06, 2 * throat.half + 0.06).rotateX(-Math.PI / 2).translate(0, 1.01, 0), new THREE.MeshBasicMaterial({ color: 0x050505 }));

    // Rollers, with brass bearings that show on the front.
    this.left = new THREE.Group();
    this.right = new THREE.Group();
    this.group.add(this.left, this.right);
    for (const [group, side] of [[this.left, -1], [this.right, 1]] as const) {
      group.position.set(side * rollers.offset, rollers.y, 0);
      add(rollerGeometry(side < 0 ? 1 : -1), toothed, group);
      const cap = body.half + 0.005;
      const bearing = new THREE.Group();
      bearing.position.set(side * rollers.offset, rollers.y - 0.17, cap);
      this.group.add(bearing);
      add(new THREE.LatheGeometry([[0, 0.035], [0.05, 0.035], [0.06, 0.03], [0.075, 0.03], [0.09, 0.025], [0.105, 0.012], [0.108, 0]].reverse().map(([r, h]) => new THREE.Vector2(r, h)), 48).rotateX(Math.PI / 2), brass, bearing);
      const nut = add(new THREE.CylinderGeometry(0.036, 0.038, 0.03, 6).rotateX(Math.PI / 2).translate(0, 0, 0.045), toothed, bearing);
      nut.name = side < 0 ? "left" : "right";
      group.userData.nut = nut;
    }

    // Chute: a dark hollow with a sloping floor behind a brass frame, and a short steel lip.
    const { halfWidth: cw, halfHeight: ch } = chute;
    const back = 0.05, front = chute.z + 0.005;
    const hollow = new THREE.BufferGeometry();
    const corners: number[][] = [];
    const face = (a: number[], b: number[], c: number[], d: number[], near: number, deep: number) => {
      const shades = [near, near, deep, deep];
      [a, b, c, a, c, d].forEach((p, i) => corners.push([...p, ...Array(3).fill(shades[[0, 1, 2, 0, 2, 3][i]!]!)]));
    };
    const [l, r] = [-cw, cw], low = chute.y - ch, high = chute.y + ch;
    face([l, low, front], [r, low, front], [r, low + 0.26, back], [l, low + 0.26, back], 0.75, 0);
    face([l, high, front], [r, high, front], [r, high, back], [l, high, back], 0.1, 0);
    face([l, low, front], [l, high, front], [l, high, back], [l, low, back], 0.4, 0);
    face([r, low, front], [r, high, front], [r, high, back], [r, low, back], 0.4, 0);
    face([l, low, back], [r, low, back], [r, high, back], [l, high, back], 0, 0);
    hollow.setAttribute("position", new THREE.Float32BufferAttribute(corners.flatMap((c) => c.slice(0, 3)), 3));
    hollow.setAttribute("color", new THREE.Float32BufferAttribute(corners.flatMap((c) => c.slice(3)), 3));
    hollow.computeVertexNormals();
    add(hollow, inside);
    add(plate(cw + 0.055, ch + 0.055, 0.075, 0.06, 0.03, 0.012).translate(0, chute.y, chute.z - 0.005), brass);
    const lip = new THREE.BoxGeometry(2 * cw - 0.03, 0.014, 0.16, 12, 1, 8);
    const p = lip.attributes.position!;
    for (let i = 0; i < p.count; i++) {
      const out = (p.getZ(i) + 0.08) / 0.16;
      p.setXYZ(i, p.getX(i), p.getY(i) + low + 0.012 - 0.05 * out ** 2, chute.z - 0.02 + 0.16 * out);
    }
    lip.computeVertexNormals();
    add(lip, steel);

    const board = 0.27;
    add(plate(board, 0.078, 0.045, 0, 0.012, 0.006).translate(0, 0.842, body.half - 0.002), brass);
    const sign = add(new THREE.PlaneGeometry(2 * board - 0.03, 0.128), red);
    sign.position.set(0, 0.842, body.half + 0.0175);

    // Hand crank on the far side.
    this.crank.position.set(-body.half - 0.02, 0.72, 0);
    this.group.add(this.crank);
    add(new THREE.CylinderGeometry(0.13, 0.15, 0.06, 40).rotateZ(Math.PI / 2), brass, this.crank);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 24).rotateZ(Math.PI / 2).translate(-0.1, 0, 0), toothed, this.crank);
    add(new RoundedBoxGeometry(0.05, 0.6, 0.1, 4, 0.022).translate(-0.19, 0.25, 0), toothed, this.crank);
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.12, 20).rotateZ(Math.PI / 2).translate(-0.25, 0.49, 0), brass, this.crank);
    const knob = new THREE.CapsuleGeometry(0.068, 0.16, 12, 28).rotateZ(Math.PI / 2).translate(-0.4, 0.49, 0);
    add(mergeVertices(knob), wood, this.crank);
    this.set(null, 0);
  }

  set(visual: GrinderVisual | null, dt: number): void {
    this.group.visible = visual !== null && visual.presence > 0;
    if (!visual) return;
    const { position, turn, load, presence } = visual;
    this.clock += dt;
    const shake = 0.007 * load;
    this.group.position.set(
      position[0] + shake * Math.sin(this.clock * 71),
      position[1] - (1 - presence) * HEIGHT + 0.6 * shake * Math.abs(Math.sin(this.clock * 53)),
      position[2] + shake * Math.sin(this.clock * 61 + 1));
    this.group.rotation.set(0.5 * shake * Math.sin(this.clock * 47), 0, 0.7 * shake * Math.sin(this.clock * 59));
    this.left.rotation.z = -turn;
    this.right.rotation.z = turn;
    (this.left.userData.nut as THREE.Mesh).rotation.z = -turn;
    (this.right.userData.nut as THREE.Mesh).rotation.z = turn;
    this.crank.rotation.x = turn * 0.5;
  }

  /** Grows a box so that it holds the machine too. */
  extend(box: THREE.Box3): void {
    if (!this.group.visible) return;
    const { x, y, z } = this.group.position;
    const half = mouth.half + SHEET;
    box.expandByPoint(new THREE.Vector3(x - half, 0, z - half)).expandByPoint(new THREE.Vector3(x + half, Math.max(y + HEIGHT, 0), z + half));
  }

  dispose(): void {
    for (const texture of this.textures) texture.dispose();
  }
}
