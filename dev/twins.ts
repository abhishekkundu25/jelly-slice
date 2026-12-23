// A blind test: the reference on one side and another solver on the other, both under the same hand.
import * as THREE from "three";
import { createPhysics as createReference } from "../bench/reference/physics/index.ts";
import { Adaptive } from "../bench/research/renormalise/solver/adaptive.ts";
import { coarsen } from "../bench/research/renormalise/solver/coarsen.ts";
import { REFERENCE_CELL, renormalised } from "../bench/research/renormalise/solver/couplings.ts";
import { createPhysics as createWide } from "../bench/research/renormalise/solver/index.ts";
import { View } from "../src/app/view";
import type { BodyShape, BodyState, CutPlane, DeformedSurface, MouldId, Physics, ToolCollider, Vec3 } from "../src/core/types";
import { createMould, cutBody, deformSurface } from "../src/geometry";
import { createStage, FLAVOURS, type ToolVisual } from "../src/render";

const FRAME = 1 / 60;
const SLOW = 1 / 6;
const MOULDS: readonly MouldId[] = ["pudding", "cube", "ring", "heart", "star", "dome", "bear", "bunny", "duck", "octopus"];
const TOOLS = { hand: "Pull", finger: "Poke", hit: "Hit", knife: "Slice", mallet: "Smash" } as const;
type ToolName = keyof typeof TOOLS;

interface Maker {
  readonly name: string;
  make(): Physics;
  shape(id: MouldId): BodyShape;
}
const original: Maker = { name: "Original", make: () => createReference(), shape: (id) => createMould(id, REFERENCE_CELL) };
const RIVALS: Record<string, Maker> = {
  adaptive: { name: "coarse, fine under your hand", make: () => new Adaptive(), shape: original.shape },
  coarse: { name: "coarse everywhere", make: () => createWide(360, renormalised), shape: (id) => coarsen(original.shape(id), 2) },
  same: { name: "the original too (a check)", make: original.make, shape: original.shape },
};

const vec3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

interface Piece {
  shown: DeformedSurface;
  before: DeformedSurface;
  now: DeformedSurface;
}
const allocate = (shape: BodyShape): DeformedSurface => ({ position: new Float32Array(shape.surface.rest.length), normal: new Float32Array(shape.surface.rest.length) });

/** One of the two pictures, with a world of its own. */
class Side {
  readonly canvas: HTMLCanvasElement;
  readonly label: HTMLElement;
  readonly echo: HTMLElement;
  readonly view: View;
  maker = original;
  physics!: Physics;
  private readonly stage;
  private readonly pieces = new Map<number, Piece>();
  private readonly fronts: { point: Vec3; radius: number }[] = [];
  private grabId = 0;

  constructor(section: HTMLElement) {
    this.canvas = section.querySelector("canvas")!;
    this.label = section.querySelector(".label")!;
    this.echo = section.querySelector(".echo")!;
    this.stage = createStage(this.canvas);
    this.stage.warmUp();
    this.stage.setQuality("medium");
    this.view = new View(this.stage.camera, this.canvas);
    const fit = () => this.stage.resize(this.canvas.clientWidth, this.canvas.clientHeight, devicePixelRatio);
    new ResizeObserver(fit).observe(this.canvas);
    fit();
  }

  start(maker: Maker): void {
    for (const id of this.pieces.keys()) this.stage.removeBody(id);
    this.pieces.clear();
    this.fronts.length = 0;
    this.grabId = 0;
    this.stage.clearDebris();
    this.maker = maker;
    this.physics = maker.make();
  }

  drop(mould: MouldId, at: Vec3): void {
    this.show(this.physics.addBody(this.maker.shape(mould), at));
  }

  private show(state: BodyState): void {
    const piece: Piece = { shown: allocate(state.shape), before: allocate(state.shape), now: allocate(state.shape) };
    for (const surface of Object.values(piece)) deformSurface(state.shape, state.position, surface);
    this.stage.addBody(state.id, state.shape, piece.shown, { flavour });
    this.pieces.set(state.id, piece);
  }

  cut(plane: CutPlane, only?: number, welded = false): void {
    for (const id of only === undefined ? [...this.physics.bodies.keys()] : [only]) {
      const body = this.physics instanceof Adaptive ? this.physics.focus(id) : this.physics.bodies.get(id);
      const result = body && cutBody(body, plane);
      if (!result) continue;
      const parts = this.physics.splitBody(id, result, welded);
      this.stage.removeBody(id);
      this.pieces.delete(id);
      for (const part of parts) this.show(part);
    }
  }

  /** The jelly under the ray, or the nearest one if the ray just misses it here. */
  touch(ray: THREE.Ray, fallback: Vec3 | null): { id: number; point: Vec3; normal: Vec3 } | null {
    const hit = this.physics.raycast(vec3(ray.origin), vec3(ray.direction));
    if (hit) return { id: hit.bodyId, point: hit.point, normal: hit.normal };
    if (!fallback) return null;
    let id = 0, nearest = 0.6;
    for (const body of this.physics.bodies.values()) for (let o = 0; o < body.position.length; o += 3) {
      const d = Math.hypot(body.position[o]! - fallback[0], body.position[o + 1]! - fallback[1], body.position[o + 2]! - fallback[2]);
      if (d < nearest) (nearest = d), (id = body.id);
    }
    return id ? { id, point: fallback, normal: [0, 1, 0] } : null;
  }

  grab(ray: THREE.Ray, point: Vec3): void {
    const hit = this.touch(ray, point);
    if (hit) this.grabId = this.physics.grab(hit.id, point, 0.42);
  }
  pull(target: Vec3): void {
    if (this.grabId) this.physics.moveGrab(this.grabId, target);
  }
  letGo(): void {
    if (this.grabId) this.physics.releaseGrab(this.grabId);
    this.grabId = 0;
  }

  step(seed: number): void {
    this.physics.step(FRAME);
    this.physics.drainImpacts();
    for (const { bodyId, point, direction } of this.physics.drainTears()) {
      if (!this.grabId) continue;
      this.cut({ origin: point, normal: direction, roughness: 0.07, seed }, bodyId, true);
      this.fronts.push({ point, radius: 0.1 });
    }
    for (const front of this.fronts) {
      front.radius += 9 * FRAME;
      const [x, y, z] = front.point;
      this.physics.releaseWelds((a, b, c) => (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2 < front.radius ** 2);
    }
    if (this.fronts[0] && this.fronts[0].radius > 3) this.fronts.shift();
    for (const [id, piece] of this.pieces) {
      const body = this.physics.bodies.get(id);
      if (!body) continue;
      [piece.before, piece.now] = [piece.now, piece.before];
      deformSurface(body.shape, body.position, piece.now);
      if (this.physics instanceof Adaptive) this.physics.glide(id, piece.now.position);
    }
  }

  /** Draws between the last two frames of physics, so that slow motion is smooth and shows no solver's step. */
  draw(share: number, dt: number, tool: ToolVisual): void {
    for (const [id, { shown, before, now }] of this.pieces) {
      let moved = false;
      for (const field of ["position", "normal"] as const) {
        const a = before[field], b = now[field], out = shown[field];
        for (let i = 0; i < out.length; i++) {
          const x = Math.fround(a[i]! + share * (b[i]! - a[i]!));
          moved ||= x !== out[i];
          out[i] = x;
        }
      }
      if (moved) this.stage.updateBody(id);
    }
    this.stage.setTool(tool);
    this.view.update(dt);
    this.stage.render(dt);
  }
}

const sides = [...document.querySelectorAll<HTMLElement>(".side")].map((section) => new Side(section));
let flavour = FLAVOURS[0]!;
let answer = 0;
let guessed = false;
let tool: ToolName = "hand";
let slow = false;
let frames = 0, waiting = 0;
const score = JSON.parse(localStorage.getItem("jelly-twins") ?? '{"right":0,"wrong":0}') as { right: number; wrong: number };

/** What the hand is busy with. Both sides get the same points in space. */
let press: { side: Side; tool: ToolName | "orbit"; x: number; y: number; from: { x: number; y: number }; point: THREE.Vector3; inward: THREE.Vector3; held: number } | null = null;
const finger = { at: new THREE.Vector3(), radius: 0.15 };
/** Things that happen in a later frame of physics, on both sides alike. */
const later: { frame: number; run: (side: Side) => void }[] = [];

function begin(newPair: boolean): void {
  const rival = RIVALS[find<HTMLSelectElement>("rival").value]!;
  if (newPair) {
    answer = Math.random() < 0.5 ? 0 : 1;
    guessed = false;
    flavour = FLAVOURS[Math.floor(Math.random() * 5)]!;
  }
  later.length = 0;
  sides.forEach((side, i) => {
    side.start(i === answer ? original : rival);
    side.drop(find<HTMLSelectElement>("mould").value as MouldId, [0, 0.55, 0]);
  });
  showState();
}

function showState(): void {
  for (const id of ["left", "right"]) find(id).hidden = guessed;
  find("next").hidden = !guessed;
  find("question").textContent = guessed ? "You can go on playing with this pair." : "Which one is the original?";
  const total = score.right + score.wrong;
  find("score").textContent = total ? `${score.right} right, ${score.wrong} wrong` : "No guesses yet";
  sides.forEach((side, i) => {
    side.label.hidden = !guessed;
    side.label.textContent = i === answer ? "The original" : `The other one: ${side.maker.name}`;
  });
}

function guess(i: number): void {
  if (guessed) return;
  guessed = true;
  // Two originals only show how sure one can feel about nothing.
  if (sides[1 - answer]!.maker !== RIVALS.same) score[i === answer ? "right" : "wrong"]++;
  localStorage.setItem("jelly-twins", JSON.stringify(score));
  sides.forEach((side, k) => {
    side.label.classList.toggle("right", k === i && i === answer);
    side.label.classList.toggle("wrong", k === i && i !== answer);
  });
  showState();
}

function dropAnother(): void {
  const mould = find<HTMLSelectElement>("mould").value as MouldId;
  // As high above the higher of the two piles, so that both jellies fall as far.
  let top = 0;
  for (const { physics } of sides) for (const { position } of physics.bodies.values()) for (let o = 1; o < position.length; o += 3) top = Math.max(top, position[o]!);
  const at: Vec3 = [0.3 * (Math.random() - 0.5), Math.min(6, top + 0.9), 0.3 * (Math.random() - 0.5)];
  for (const side of sides) if (side.physics.bodies.size < 36) side.drop(mould, at);
}

function smash(point: Vec3): void {
  const { x, z } = new THREE.Vector3(...point);
  later.push({ frame: frames, run: ({ physics }) => physics.impulse([x, 1.1, z], 1.3, [0, -9, 0]) });
  for (let round = 0; round < 4; round++) {
    const angle = 2 * Math.PI * Math.random(), tilt = 1.3 * (Math.random() - 0.5), length = Math.hypot(1, tilt), seed = Math.floor(1e6 * Math.random());
    const offset = [0, 1, 2].map(() => 0.2 * (Math.random() - 0.5));
    later.push({ frame: frames + round, run: (side) => {
      for (const { id, position } of [...side.physics.bodies.values()]) {
        if (side.physics.bodies.size >= 36) return;
        const middle = [0, 0, 0];
        position.forEach((p, i) => (middle[i % 3]! += (3 * p) / position.length));
        const origin = middle.map((m, k) => m + offset[k]!) as unknown as Vec3;
        side.cut({ origin, normal: [Math.cos(angle + id) / length, tilt / length, Math.sin(angle + id) / length], roughness: 0.09, seed }, id);
      }
    } });
  }
  later.push({ frame: frames + 4, run: ({ physics }) => physics.blast([x, 0.1, z], 1.8, 7) });
}

function slice(view: View, from: { x: number; y: number }, to: { x: number; y: number }): void {
  const a = view.ray(from.x, from.y).clone(), b = view.ray(to.x, to.y).clone();
  const normal = new THREE.Vector3().crossVectors(a.direction, b.direction).normalize();
  if (!Number.isFinite(normal.x) || normal.lengthSq() < 0.5) return;
  const plane: CutPlane = { origin: vec3(a.origin), normal: vec3(normal), roughness: 0, seed: 1 };
  later.push({ frame: frames, run: (side) => {
    side.cut(plane);
    for (const { position, velocity } of side.physics.bodies.values()) {
      let sum = 0;
      for (let o = 0; o < position.length; o += 3) sum += normal.x * (position[o]! - a.origin.x) + normal.y * (position[o + 1]! - a.origin.y) + normal.z * (position[o + 2]! - a.origin.z);
      const push = 0.7 * Math.sign(sum);
      for (let o = 0; o < velocity.length; o += 3) (velocity[o]! += push * normal.x), (velocity[o + 2]! += push * normal.z);
    }
  } });
}

for (const side of sides) {
  const { canvas, view } = side;
  canvas.addEventListener("pointerdown", (event) => {
    canvas.setPointerCapture(event.pointerId);
    const { clientX: x, clientY: y } = event;
    const ray = view.ray(x, y).clone(), hit = side.touch(ray, null);
    const start = { side, x, y, from: { x, y }, held: 0, point: new THREE.Vector3(...(hit?.point ?? [0, 0, 0])), inward: ray.direction.clone() };
    press = { ...start, tool: hit || tool === "knife" ? tool : "orbit" };
    if (!hit) return;
    if (tool === "hand") for (const other of sides) other.grab(ray, hit.point);
    if (tool === "finger") {
      press.inward.addScaledVector(new THREE.Vector3(...hit.normal), -1.4).normalize();
      finger.at.copy(press.point).addScaledVector(press.inward, -finger.radius);
    }
    if (tool === "hit") {
      const way = ray.direction.clone().setY(0).normalize().multiplyScalar(5), point = hit.point;
      later.push({ frame: frames, run: ({ physics }) => physics.impulse(point, 1.1, [way.x, -3, way.z]) });
    }
    if (tool === "mallet") smash(hit.point);
  });
  canvas.addEventListener("pointermove", (event) => {
    const box = canvas.getBoundingClientRect();
    for (const other of sides) {
      other.echo.hidden = other === side || !event.isPrimary;
      other.echo.style.left = `${event.clientX - box.left}px`;
      other.echo.style.top = `${event.clientY - box.top}px`;
    }
    if (!press || press.side !== side) return;
    if (press.tool === "orbit") for (const other of sides) other.view.orbit(event.clientX - press.x, event.clientY - press.y);
    press.x = event.clientX;
    press.y = event.clientY;
    if (press.tool === "hand" || press.tool === "finger") press.point.copy(view.onFacingPlane(press.x, press.y, press.point));
  });
  const end = () => {
    if (press?.tool === "hand") for (const other of sides) other.letGo();
    if (press?.tool === "knife" && Math.hypot(press.x - press.from.x, press.y - press.from.y) > 24) slice(press.side.view, press.from, { x: press.x, y: press.y });
    press = null;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("pointerleave", () => sides.forEach((other) => (other.echo.hidden = true)));
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    for (const other of sides) other.view.zoom(Math.exp(event.deltaY * 0.001));
  }, { passive: false });
}

for (const [name, text] of Object.entries(TOOLS)) {
  const button = document.createElement("button");
  button.textContent = text;
  button.setAttribute("aria-pressed", String(name === tool));
  button.addEventListener("click", () => {
    tool = name as ToolName;
    for (const other of find("tools").children) other.setAttribute("aria-pressed", String(other === button));
  });
  find("tools").append(button);
}
find("mould").append(...MOULDS.map((id) => new Option(id[0]!.toUpperCase() + id.slice(1), id)));
find("rival").append(...Object.entries(RIVALS).map(([id, { name }]) => new Option(name, id)));
find("left").addEventListener("click", () => guess(0));
find("right").addEventListener("click", () => guess(1));
find("next").addEventListener("click", () => begin(true));
find("again").addEventListener("click", () => begin(false));
find("drop").addEventListener("click", dropAnother);
find("mould").addEventListener("change", () => begin(false));
find("rival").addEventListener("change", () => begin(true));
find("forget").addEventListener("click", () => {
  score.right = score.wrong = 0;
  localStorage.removeItem("jelly-twins");
  showState();
});
find("slow").addEventListener("click", () => {
  slow = !slow;
  find("slow").setAttribute("aria-pressed", String(slow));
});

function advance(): void {
  const colliders: ToolCollider[] = [];
  if (press?.tool === "finger") {
    press.held += FRAME;
    const before = finger.at.clone(), depth = 0.55 * (1 - Math.exp(-9 * press.held)) - finger.radius;
    const goal = press.point.clone().addScaledVector(press.inward, depth);
    goal.y = Math.max(finger.radius, goal.y);
    finger.at.lerp(goal, 1 - Math.exp(-26 * FRAME));
    const velocity = finger.at.clone().sub(before).divideScalar(FRAME).clampLength(0, 25);
    colliders.push({ type: "sphere", center: vec3(finger.at), velocity: vec3(velocity), radius: finger.radius });
  }
  const due = later.filter(({ frame }) => frame <= frames);
  for (const event of due) later.splice(later.indexOf(event), 1);
  // The original goes first in one frame and second in the next, so that neither side is favoured.
  for (const side of frames % 2 ? sides : [...sides].reverse()) {
    Object.assign(side.physics.material, { firmness: +find<HTMLInputElement>("firmness").value, damping: +find<HTMLInputElement>("damping").value });
    side.physics.tools = colliders;
    if (press?.tool === "hand") side.pull(vec3(press.point));
    for (const { run } of due) run(side);
    side.step(frames);
  }
  frames++;
}

let last = performance.now();
function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  waiting += (dt * (slow ? SLOW : 1)) / FRAME;
  for (; waiting >= 1; waiting--) advance();
  const visual: ToolVisual = { type: "none" };
  for (const side of sides) side.draw(waiting, dt, visual);
}

begin(true);
requestAnimationFrame(loop);
// For tests of this page.
Object.assign(window, { twins: { sides, get answer() { return answer; } } });
