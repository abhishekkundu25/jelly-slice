// The page behind bench/render.mjs. Parameters: scene, quality. Draws only when the driver asks.
import * as THREE from "three";
import { GRINDER } from "../../src/core/grinder";
import type { DeformedSurface } from "../../src/core/types";
import { createStage, FLAVOURS, type Quality } from "../../src/render";
import { deformSurface } from "../reference/deform";
import { compareFrames, compareNeighbours, reader } from "./reuse";
import { tweak } from "./tweak";
import { install, resultOf, timePasses, timerOf, watchCalls, type PassTime } from "./probe";
import { SCENES } from "./scenes";

const query = new URLSearchParams(location.search);
const canvas = document.querySelector("canvas")!;

let state = 1;
/**
 * Crumbs and painted textures take their numbers from Math.random, but so does three.js for its ids. The seed
 * is set again before every use, or one more material would change the grain of the steel.
 */
Math.random = () => {
  state = (Math.imul(state, 48271) >>> 0) % 0x7fffffff;
  return state / 0x7fffffff;
};

const createElement = document.createElement.bind(document);
document.createElement = (tag: string) => {
  state = 1;
  return createElement(tag);
};

install();
if (query.has("tweak")) tweak(query.get("tweak")!.split(","));
const scene = SCENES[query.get("scene") ?? "pudding"]!();
const stage = createStage(canvas);
stage.warmUp();
stage.setQuality((query.get("quality") ?? "high") as Quality);
stage.resize(innerWidth, innerHeight, devicePixelRatio);

function look(frame: number): void {
  const { pitch, distance } = scene.camera, yaw = scene.camera.yaw + frame * (scene.turnPerFrame ?? 0);
  const target = scene.camera.target.map((v, i) => v + frame * (scene.slidePerFrame?.[i] ?? 0)) as [number, number, number];
  stage.camera.position
    .set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch))
    .multiplyScalar(distance)
    .add(new THREE.Vector3(...target));
  stage.camera.lookAt(...target);
  stage.camera.updateMatrixWorld();
}

const surfaces = scene.actors.map(({ shape }): DeformedSurface => {
  const length = shape.surface.rest.length;
  return { position: new Float32Array(length), normal: new Float32Array(length) };
});

/** The same bend as in src/app/hole.ts. */
function warp({ position: p }: DeformedSurface): void {
  const { center: [cx, cy, cz] } = scene.hole!;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i]! - cx, y = p[i + 1]! - cy, z = p[i + 2]! - cz;
    const square = x * x + y * y + z * z;
    if (square > 0.36) continue;
    const s = THREE.MathUtils.smoothstep(Math.sqrt(square), 0.12, 0.6);
    p[i] = cx + s * x;
    p[i + 1] = cy + s * y;
    p[i + 2] = cz + s * z;
  }
}

function deform(index: number, frame: number): void {
  const { shape, nodes } = scene.actors[index]!;
  const span = Math.max(1, 2 * nodes.length - 2);
  const at = frame % span;
  deformSurface(shape, nodes[at < nodes.length ? at : span - at]!, surfaces[index]!);
  if (scene.hole) warp(surfaces[index]!);
}

scene.actors.forEach(({ shape, flavour }, i) => {
  deform(i, 0);
  stage.addBody(i, shape, surfaces[i]!, { flavour: FLAVOURS[flavour]! });
});
state = 1;
if (scene.splash) stage.splash([0, 0.5, 0], [0, 1, 0.3], scene.splash, FLAVOURS[0]!);

let frame = 0;
let { spatula } = scene;
let uploads = 0;
function draw(): void {
  const moves = frame < (scene.restsAfter ?? Infinity);
  if (moves) scene.actors.forEach((_, i) => deform(i, frame));
  look(frame);
  const start = performance.now();
  if (moves) scene.actors.forEach((_, i) => stage.updateBody(i));
  stage.setHole(scene.hole ?? null);
  const { grinder } = scene;
  stage.setGrinder(grinder ? { position: GRINDER.place, turn: 0.3 + frame * grinder.turnPerFrame, load: grinder.load, presence: 1 } : null);
  stage.setTool(spatula ? { type: "spatula", position: spatula.position, yaw: 0.6 } : { type: "none" });
  stage.render(1 / 60);
  uploads = performance.now() - start;
  frame++;
}

/** The picture may fill only the lower left corner of the canvas, which the page then enlarges. */
const { a, d } = new DOMMatrix(getComputedStyle(canvas).transform);
const [width, height] = [Math.round(canvas.width / a), Math.round(canvas.height / d)];
const gl = canvas.getContext("webgl2")!;
const pixel = new Uint8Array(4);
const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
const quantiles = (list: number[]) => {
  const sorted = list.toSorted((a, b) => a - b);
  return { median: sorted[sorted.length >> 1]!, p95: sorted[Math.floor(sorted.length * 0.95)]! };
};

/** What `shoot` returned last. A renderer that sees that nothing moved draws nothing, and the canvas is then empty. */
let shown = "";

const api = {
  draw,
  size: [width, height],
  vertices: surfaces.reduce((sum, { position }) => sum + position.length / 3, 0),
  bodies: surfaces.length,

  /** Draws on until `count` frames are done, and returns the last picture as RGBA in base64, bottom row first. */
  shoot(count: number): string {
    while (frame < count) draw();
    const bytes = new Uint8Array(4 * width * height);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    if (shown && bytes.every((byte, i) => i % 4 === 3 || byte === 0)) return shown;
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return (shown = btoa(text));
  },

  /**
   * `flow`: time per frame when frames follow each other without a pause, which keeps the GPU at its highest
   * clock. `gpu`: one timer query around a frame after a pause, as in an app with time to spare. The clock is
   * then lower. `cpu`: uploads and draw calls.
   */
  async time(count: number) {
    const timer = timerOf(gl);
    const gpu: number[] = [], cpu: number[] = [];
    for (let i = 0; i < 20; i++) draw();
    sync();
    for (let i = 0; i < count; i++) {
      const query = gl.createQuery()!;
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      draw();
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      cpu.push(uploads);
      gpu.push(await resultOf(gl, query));
    }
    const flows: number[] = [];
    for (let round = 0; round < 8; round++) {
      sync();
      const start = performance.now();
      for (let i = 0; i < 12; i++) draw();
      sync();
      flows.push((performance.now() - start) / 12);
    }
    return { gpu: quantiles(gpu), cpu: quantiles(cpu), flow: Math.min(...flows) };
  },

  /**
   * Lets the page run by itself and changes the quality on the way, like the governor does. Every frame is drawn
   * `load` times, which stands for a slower GPU. Returns the milliseconds of each frame, from one call of the
   * browser to the next, the time the script took, and the slowest calls of WebGL in it.
   */
  async change(steps: readonly (Quality | "spatula" | "hand")[], load: number, every: number) {
    const frames: { gap: number; script: number; calls: string[]; step?: string }[] = [];
    const slow = watchCalls(0.5);
    let last = await new Promise<number>(requestAnimationFrame);
    for (let i = 0; i < every * (steps.length + 1); i++) {
      const start = performance.now();
      const step = i > 0 && i % every === 0 ? steps[i / every - 1] : undefined;
      if (step === "spatula" || step === "hand") spatula = step === "spatula" ? { position: [0.9, 0.3, 0.9] } : undefined;
      else if (step) stage.setQuality(step);
      for (let j = 0; j < load; j++) draw();
      const script = performance.now() - start;
      const now = await new Promise<number>(requestAnimationFrame);
      frames.push({ gap: now - last, script, calls: slow.splice(0), ...(step && { step }) });
      last = now;
    }
    return frames;
  },

  /** Compares what the shader of the jelly found in two frames that follow each other, for every tenth frame. */
  reuse(count: number) {
    const read = reader(gl), rows = [];
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < 8; j++) draw();
      const before = read(draw), now = read(draw);
      rows.push({ time: compareFrames(now, before), space: compareNeighbours(now) });
    }
    return rows;
  },

  /** Median time of every pass. */
  async passes(count: number): Promise<PassTime[]> {
    const runs: PassTime[][] = [];
    for (let i = 0; i < 10; i++) draw();
    for (let i = 0; i < count; i++) runs.push(await timePasses(gl, draw));
    return runs[0]!.map((pass, i) => ({ ...pass, time: quantiles(runs.map((run) => run[i]?.time ?? 0)).median }));
  },
};
declare global {
  interface Window { api: typeof api }
}
window.api = api;
