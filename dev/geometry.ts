// URL: ?mould=pudding|all &yaw=30 &pitch=20 &zoom=1 &wire=1 &cells=1 &deform=0..1
//      &cuts=N &rough=0.05 &seed=1 &gap=0.3 (exploded pieces) &plane=ox,oy,oz,nx,ny,nz (first cut)
//      &plain=1 (one colour, to look for seams) &gloss=0.05 &flat=1 &cell=0.17 &tx,ty,tz (camera target)
import * as THREE from "three";
import { cutBody, createMould, deformSurface } from "../src/geometry/index.ts";
import type { BodyShape, BodyState, CutPlane, MouldId, Vec3 } from "../src/core/types.ts";

const query = new URLSearchParams(location.search);
const number = (name: string, fallback: number): number => Number(query.get(name) ?? fallback);
const ids: MouldId[] = ["pudding", "ring", "dome", "cube", "heart", "star", "bear"];
const chosen = (query.get("mould") ?? "pudding") as MouldId | "all";

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(devicePixelRatio);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#20242c");
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(studio()).texture;
scene.environmentIntensity = 0.75;
const sun = new THREE.DirectionalLight("#ffffff", 1.6);
sun.position.set(3, 5, 2);
scene.add(sun);

function studio(): THREE.Scene {
  const room = new THREE.Scene();
  room.background = new THREE.Color("#30343c");
  const strip = (x: number, y: number, z: number, w: number, h: number): void => {
    const light = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 9, 9), side: THREE.DoubleSide }),
    );
    light.position.set(x, y, z);
    light.lookAt(0, 0, 0);
    room.add(light);
  };
  strip(-6, 5, 4, 2, 6);
  strip(6, 4, -2, 1.5, 6);
  strip(0, 8, 0, 4, 1.5);
  return room;
}

const colours = ["#d8283c", "#e0a020", "#2f9e5a", "#3a78d8", "#a04ad0", "#d0603a", "#40b0b0", "#c04080"];

function show(shape: BodyShape, position: Float32Array, offset: Vec3, colour: string): void {
  const count = shape.surface.kind.length;
  const out = { position: new Float32Array(count * 3), normal: new Float32Array(count * 3) };
  deformSurface(shape, position, out);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(out.position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(out.normal, 3));
  const tint = new Float32Array(count * 3);
  const skin = new THREE.Color(colour);
  const cut = skin.clone().lerp(new THREE.Color("#ffffff"), 0.35);
  for (let v = 0; v < count; v++) (shape.surface.kind[v] === 0 || query.has("plain") ? skin : cut).toArray(tint, v * 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(tint, 3));
  geometry.setIndex(new THREE.BufferAttribute(shape.surface.indices, 1));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: number("gloss", 0.18), polygonOffset: true, polygonOffsetFactor: 1,
      flatShading: query.has("flat"),
    }),
  );
  mesh.position.set(...offset);
  scene.add(mesh);
  if (query.has("wire")) {
    const lines = new THREE.LineSegments(
      new THREE.WireframeGeometry(geometry),
      new THREE.LineBasicMaterial({ color: "#000000", transparent: true, opacity: 0.45 }),
    );
    lines.position.copy(mesh.position);
    scene.add(lines);
  }
  if (query.has("cells")) scene.add(latticeLines(shape, position, offset));
}

function latticeLines(shape: BodyShape, position: Float32Array, offset: Vec3): THREE.LineSegments {
  const points: number[] = [];
  const { cells } = shape.lattice;
  for (let c = 0; c < cells.length; c += 8) {
    for (let corner = 0; corner < 8; corner++) {
      for (const bit of [1, 2, 4]) {
        if (corner & bit) continue;
        for (const node of [cells[c + corner], cells[c + corner + bit]]) {
          points.push(...position.subarray(node * 3, node * 3 + 3));
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: "#ffe080" }));
  lines.position.set(...offset);
  return lines;
}

function bend(rest: Float32Array, amount: number): Float32Array {
  const out = new Float32Array(rest.length);
  for (let i = 0; i < rest.length; i += 3) {
    const [x, y, z] = [rest[i], rest[i + 1], rest[i + 2]];
    const twist = amount * 1.1 * y;
    const spread = 1 + amount * 0.25 * Math.cos(2 * y);
    out[i] = spread * (x * Math.cos(twist) - z * Math.sin(twist)) + amount * 0.5 * y * y;
    out[i + 1] = y * (1 - 0.25 * amount) + amount * 0.18 * Math.sin(2.5 * x);
    out[i + 2] = spread * (x * Math.sin(twist) + z * Math.cos(twist));
  }
  return out;
}

interface Part {
  readonly shape: BodyShape;
  readonly position: Float32Array;
}

function slice(part: Part, plane: CutPlane): Part[] {
  const state: BodyState = { id: 0, ...part, velocity: new Float32Array(part.position.length) };
  const began = performance.now();
  const result = cutBody(state, plane);
  console.log(`cut ${(performance.now() - began).toFixed(1)} ms, ${result ? result.pieces.length : "no"} pieces`);
  if (!result) return [part];
  return result.pieces.map((piece) => {
    const position = new Float32Array(piece.sourceNode.length * 3);
    piece.sourceNode.forEach((source, node) => {
      position.set(part.position.subarray(source * 3, source * 3 + 3), node * 3);
    });
    return { shape: piece.shape, position };
  });
}

function centre(part: Part): THREE.Vector3 {
  const sum = new THREE.Vector3();
  for (let i = 0; i < part.position.length; i += 3) sum.add(new THREE.Vector3().fromArray(part.position, i));
  return sum.multiplyScalar(3 / part.position.length);
}

function planes(): CutPlane[] {
  const roughness = number("rough", 0);
  const seed = number("seed", 1);
  let state = seed * 7919;
  const random = (): number => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  const given = query.get("plane")?.split(",").map(Number);
  return Array.from({ length: number("cuts", 0) }, (_, i) => {
    const normal = new THREE.Vector3(random() - 0.5, (random() - 0.5) * 0.6, random() - 0.5).normalize();
    const origin = new THREE.Vector3((random() - 0.5) * 0.7, 0.3 + random() * 0.4, (random() - 0.5) * 0.7);
    if (i === 0 && given) {
      origin.fromArray(given);
      normal.fromArray(given, 3).normalize();
    }
    return { origin: origin.toArray(), normal: normal.toArray(), roughness, seed: seed + i };
  });
}

const layout: Vec3[] =
  chosen === "all"
    ? ids.map((_, i): Vec3 => (i < 4 ? [(i - 1.5) * 2.5, 0, -1.3] : [(i - 5) * 2.5, 0, 1.5]))
    : [[0, 0, 0]];
(chosen === "all" ? ids : [chosen]).forEach((id, slot) => {
  const began = performance.now();
  const shape = createMould(id, query.has("cell") ? number("cell", 0.17) : undefined);
  console.log(
    `${id}: ${shape.surface.kind.length} vertices, ${shape.lattice.fill.length} cells, ` +
      `volume ${shape.volume.toFixed(3)}, ${(performance.now() - began).toFixed(0)} ms`,
  );
  let parts: Part[] = [{ shape, position: bend(shape.lattice.nodeRest, number("deform", 0)) }];
  const middle = centre(parts[0]);
  for (const plane of planes()) parts = parts.flatMap((part) => slice(part, plane));
  parts.forEach((part, i) => {
    const push = centre(part).sub(middle).multiplyScalar(number("gap", 0));
    const [x, y, z] = layout[slot];
    show(part.shape, part.position, [x + push.x, y + push.y, z + push.z], colours[(query.has("plain") ? slot : i + slot) % colours.length]);
  });
});

const yaw = THREE.MathUtils.degToRad(number("yaw", 25));
const pitch = THREE.MathUtils.degToRad(number("pitch", 28));
const distance = (chosen === "all" ? 13 : 5.2) / number("zoom", 1);
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.05, 100);
const target = new THREE.Vector3(number("tx", 0), number("ty", 0.5), number("tz", 0));
camera.position
  .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
  .multiplyScalar(distance)
  .add(target);
camera.lookAt(target);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.render(scene, camera);
