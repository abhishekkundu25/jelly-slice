import * as THREE from "three";
import type { ToolCollider, Vec3 } from "../src/core/types.ts";
import { createPhysics } from "../src/physics/index.ts";
import { buildJelly, cylinder, roundedBox, splitJelly, type TestJelly } from "./physics.shapes.ts";

const physics = createPhysics();
const jellies = new Map<number, TestJelly>();
const meshes = new Map<number, THREE.Mesh>();

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xd9d4cc);
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 3.2, 8);
camera.lookAt(0, 0.7, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x998877, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(4, 7, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
scene.add(sun);
const table = new THREE.Mesh(new THREE.CircleGeometry(7, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xefe9df }));
table.receiveShadow = true;
scene.add(table);
const finger = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshStandardMaterial({ color: 0x4466aa }));
finger.visible = false;
scene.add(finger);

function add(jelly: TestJelly, at: Vec3, velocity?: Vec3): number {
  const { id } = physics.addBody(jelly.shape, at, velocity);
  jellies.set(id, jelly);
  return id;
}

/** Cuts every body along a rest-space plane. */
function cut(normal: Vec3, offset: number, welded = false): void {
  for (const id of [...physics.bodies.keys()]) {
    const { result, jellies: halves } = splitJelly(jellies.get(id)!, normal, offset);
    if (result.pieces.some((p) => p.shape.surface.indices.length === 0)) continue;
    physics.splitBody(id, result, welded).forEach((piece, i) => jellies.set(piece.id, halves[i]));
    jellies.delete(id);
  }
}

const box = buildJelly(roundedBox(2, 1.3, 2, 0.2), [2, 1.3, 2]);
const small = buildJelly(roundedBox(1.2, 0.7, 1.2, 0.12), [1.2, 0.7, 1.2]);
const tub = buildJelly(cylinder(1, 1.3, 0.2), [2, 1.3, 2]);

const scenes: Record<string, () => void> = {
  box: () => void add(box, [0, 0, 0]),
  tub: () => void add(tub, [0, 0, 0]),
  drop: () => void add(box, [0, 1.5, 0]),
  stack: () => {
    add(box, [0, 0, 0]);
    add(small, [0.1, 1.5, 0]);
    add(small, [-0.1, 2.6, 0.1]);
  },
  slices: () => {
    add(box, [0, 0, 0]);
    settle();
    cut([1, 0, 0], -0.31);
    cut([1, 0, 0], 0.4);
  },
  pieces: () => {
    add(box, [0, 0, 0]);
    settle();
    for (const at of [-0.45, 0.05, 0.5]) cut([1, 0, 0], at);
    for (const at of [-0.33, 0.35]) cut([0, 0, 1], at);
  },
};

function settle(): void {
  for (let i = 0; i < 120; i++) physics.step(1 / 60);
}

function load(name: string): void {
  physics.clear();
  jellies.clear();
  scenes[name]();
}

function draw(): void {
  for (const [id, mesh] of meshes) {
    if (physics.bodies.has(id)) continue;
    scene.remove(mesh);
    mesh.geometry.dispose();
    meshes.delete(id);
  }
  for (const [id, body] of physics.bodies) {
    const { surface, lattice, embedding } = body.shape;
    let mesh = meshes.get(id);
    if (!mesh) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(surface.rest.length), 3));
      geometry.setIndex(new THREE.BufferAttribute(surface.indices, 1));
      const color = new THREE.Color().setHSL((id * 0.13) % 1, 0.75, 0.5);
      mesh = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color, roughness: 0.15, clearcoat: 1 }));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      meshes.set(id, mesh);
      scene.add(mesh);
    }
    const out = mesh.geometry.getAttribute("position") as THREE.BufferAttribute;
    for (let v = 0; v < embedding.cell.length; v++) {
      const [a, b, c] = embedding.uvw.subarray(v * 3, v * 3 + 3);
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 8; k++) {
        const n = lattice.cells[embedding.cell[v] * 8 + k] * 3;
        const w = (k & 1 ? a : 1 - a) * (k & 2 ? b : 1 - b) * (k & 4 ? c : 1 - c);
        x += w * body.position[n];
        y += w * body.position[n + 1];
        z += w * body.position[n + 2];
      }
      out.setXYZ(v, x, y, z);
    }
    out.needsUpdate = true;
    mesh.geometry.computeVertexNormals();
  }
  renderer.render(scene, camera);
}

const panel = document.getElementById("panel")!;
const info = document.getElementById("info")!;
const button = (label: string, action: () => void) => {
  const element = document.createElement("button");
  element.textContent = label;
  element.onclick = action;
  panel.append(element);
};
for (const name of Object.keys(scenes)) button(name, () => load(name));
button("cut", () => cut([1, 0, 0], 0));
button("welded cut", () => cut([1, 0, 0], 0, true));
button("release top welds", () => physics.releaseWelds((_x, y) => y > 0.6));
button("smash", () => physics.blast([0, 0, 0], 3, 14));
for (const key of ["firmness", "damping"] as const) {
  const slider = Object.assign(document.createElement("input"), { type: "range", min: "0", max: "1", step: "0.01" });
  slider.value = String(physics.material[key]);
  slider.oninput = () => (physics.material[key] = Number(slider.value));
  panel.append(key, slider);
}

// Left drag grabs and pulls in the camera plane, right drag pokes with a finger.
const pointer = new THREE.Vector2();
const ray = new THREE.Raycaster();
let grab = 0;
let poking = false;
let depth = 0;
const aim = () => {
  ray.setFromCamera(pointer, camera);
  return ray.ray;
};
const along = (distance: number): Vec3 => aim().at(distance, new THREE.Vector3()).toArray();
const move = (e: PointerEvent) => pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2);
renderer.domElement.oncontextmenu = (e) => e.preventDefault();
renderer.domElement.onpointerdown = (e) => {
  move(e);
  const { origin, direction } = aim();
  const hit = physics.raycast(origin.toArray(), direction.toArray());
  if (!hit) return;
  depth = hit.distance;
  if (e.button === 0) grab = physics.grab(hit.bodyId, hit.point, 0.4);
  else poking = true;
};
onpointermove = (e) => {
  move(e);
  if (grab) physics.moveGrab(grab, along(depth));
};
onpointerup = () => {
  physics.releaseGrab(grab);
  grab = 0;
  poking = false;
};

const FINGER = 0.22;
let fingerAt: Vec3 | null = null;
function placeFinger(dt: number): void {
  if (!poking) {
    fingerAt = null;
    if (!scripted) physics.tools = [];
    return;
  }
  const { origin, direction } = aim();
  const hit = physics.raycast(origin.toArray(), direction.toArray());
  const center = along((hit?.distance ?? depth) + 0.05);
  const previous = fingerAt ?? center;
  const velocity = center.map((c, k) => (c - previous[k]) / dt) as unknown as Vec3;
  fingerAt = center;
  physics.tools = [{ type: "sphere", center, velocity, radius: FINGER }];
}

let scripted = false;
let cost = 0;
let tears = "";
function advance(frames: number, dt = 1 / 60): void {
  for (let i = 0; i < frames; i++) {
    const start = performance.now();
    physics.step(dt);
    cost += (performance.now() - start - cost) * 0.1;
    for (const t of physics.drainTears()) tears = `tear ${t.stretch.toFixed(2)} at ${t.point.map((p) => p.toFixed(2))}`;
    for (const t of physics.drainImpacts()) console.log(`impact ${t.against} ${t.speed.toFixed(1)}`);
  }
}

/** Entry points for scripted runs, which stop the clock and advance frame by frame. */
Object.assign(window, {
  lab: {
    physics, load, cut, add, settle, box, small, tub, camera,
    pause: () => (scripted = true),
    advance: (frames: number, tool?: ToolCollider) => {
      physics.tools = tool ? [tool] : [];
      finger.visible = tool?.type === "sphere";
      if (tool?.type === "sphere") {
        finger.position.set(...tool.center);
        finger.scale.setScalar(tool.radius);
      }
      advance(frames);
      draw();
    },
  },
});

load("box");
let last = performance.now();
renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (scripted) return;
  placeFinger(dt || 1 / 60);
  advance(1, dt);
  draw();
  info.textContent = `${cost.toFixed(2)} ms  ${physics.bodies.size} bodies  ${physics.weldCount} welds  ${tears}`;
});
