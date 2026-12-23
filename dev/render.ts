// Render bench. Parameters: scene, flavour, t (freezes time), tool, az, el, dist, look, open, splash, dpr, bench,
// hole (radius), feeding, hx, hy, hz, stone (power), turn, sx, sy, sz,
// grinder (presence), load, quality, clock (seconds of animation before a frozen picture).
import { GRINDER } from "../src/core/grinder";
import type { Vec3 } from "../src/core/types";
import { createStage, FLAVOURS, type Quality, type ToolVisual } from "../src/render";
import { deform, pudding, ring, split, toBody, type Mesh, type StandIn } from "./render.shapes";

const query = new URLSearchParams(location.search);
const number = (name: string, fallback: number) => Number(query.get(name) ?? fallback);
const canvas = document.querySelector("canvas")!;
const stage = createStage(canvas);
stage.warmUp();
stage.setQuality((query.get("quality") ?? "high") as Quality);
const flavourOf = (name: string | null) => FLAVOURS.find((f) => f.id === name) ?? FLAVOURS[0]!;
const flavour = flavourOf(query.get("flavour"));
const open = number("open", 0);

interface Actor {
  body: StandIn;
  warp: (p: Vec3, t: number) => Vec3;
}
const actors: Actor[] = [];

const wobble = (p: Vec3, t: number, phase = 0): Vec3 => {
  const s = Math.sin(t * 9 + phase) * 0.09, c = Math.cos(t * 7.3 + phase) * 0.05;
  const h = p[1] * p[1];
  return [p[0] * (1 + 0.04 * Math.sin(t * 8 - p[1] * 2)) + s * h, p[1] * (1 - 0.03 * Math.sin(t * 8)), p[2] + c * h];
};

function add(mesh: Mesh, offset: Vec3, yaw = 0, tint = flavour, warp: Actor["warp"] = (p, t) => wobble(p, t, offset[0])): void {
  const body = toBody(mesh);
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  const place = (p: Vec3, t: number): Vec3 => {
    const q = warp(p, t);
    return [q[0] * cos + q[2] * sin + offset[0], q[1] + offset[1], q[2] * cos - q[0] * sin + offset[2]];
  };
  deform(body, (p) => place(p, number("t", 0)));
  stage.addBody(actors.length, body.shape, body.surface, { flavour: tint });
  actors.push({ body, warp: place });
}

const tilt = (p: Vec3, angle: number, pivot: Vec3): Vec3 => {
  const c = Math.cos(angle), s = Math.sin(angle);
  const x = p[0] - pivot[0], y = p[1] - pivot[1];
  return [pivot[0] + x * c - y * s, pivot[1] + x * s + y * c, p[2]];
};

const across = (x: number, yaw = 0, roughness = 0) => ({ origin: [x, 0, 0] as Vec3, normal: [Math.cos(yaw), 0, Math.sin(yaw)] as Vec3, roughness });
const whole = () => pudding(192, 84);

const scenes: Record<string, () => void> = {
  pudding: () => add(whole(), [0, 0, 0]),
  ring: () => add(ring(200, 80), [0, 0, 0]),
  slices() {
    const [right, left] = split(whole(), across(0.25));
    const [slice, rest] = split(left, across(-0.22));
    add(rest, [-0.42, 0, 0]);
    add(slice, [0.02, 0, 0.1], -0.25);
    add(right, [0.75, 0, -0.1], -0.55);
  },
  thin() {
    const [, left] = split(whole(), across(0.06));
    const [slice] = split(left, across(-0.06));
    add(slice, [0, 0, 0], 1.15, flavour, (p) => p);
  },
  fallen() {
    const [, left] = split(whole(), across(0.12));
    const [slice, rest] = split(left, across(-0.12));
    add(rest, [-0.5, 0, -0.2], -0.35, flavour, (p) => p);
    add(slice, [0.75, 0.0, 0.7], -0.9, flavour, (p) => tilt(p, -Math.PI / 2, [0.12, 0, 0]));
  },
  torn() {
    const [right, left] = split(whole(), across(0.1, 0.2, 0.025));
    add(left, [-0.35, 0, 0], 0.5);
    add(right, [0.75, 0, 0.1], -0.7);
  },
  face() {
    const [right] = split(whole(), across(0.1, 0, number("rough", 0.025)));
    add(right, [-0.3, 0, 0], 1.1);
  },
  seam() {
    const [right, left] = split(whole(), across(0.1, number("yaw", 0.35)));
    const hinge = (side: number) => (p: Vec3): Vec3 => {
      const lift = open * Math.max(p[1] - number("depth", 0.4), 0);
      return [p[0] + side * lift, p[1], p[2]];
    };
    add(left, [0, 0, 0], 0, flavour, hinge(-1));
    add(right, [0, 0, 0], 0, flavour, hinge(1));
  },
  row() {
    FLAVOURS.forEach((f, i) => add(pudding(128, 60), [(i % 3) * 2.3 - 2.3, 0, i < 3 ? -1.2 : 1.3], 0, f));
  },
  overlap() {
    add(whole(), [-0.55, 0, -1.6], 0, flavourOf("lime"));
    add(whole(), [0.5, 0, 0.4], 0, flavourOf("strawberry"));
    add(ring(160, 60), [1.7, 0, -1.4], 0, flavourOf("orange"));
  },
  mill() {
    add(whole(), [1, 0, 0.3]);
    const [x, , z] = GRINDER.place;
    const chunk = (p: Vec3): Vec3 => [p[0] * 0.6, p[1] * 0.6, p[2] * 0.6];
    add(pudding(128, 60), [x + 0.1, 1.72, z], 0.4, flavourOf("lime"), chunk);
  },
  many() {
    for (let i = 0; i < 10; i++) {
      const a = i * 2.4, r = 0.85 * Math.sqrt(i);
      const [right, left] = split(pudding(100, 50), across(0.2, i));
      const [slice, rest] = split(left, across(-0.3, i));
      const at: Vec3 = [Math.cos(a) * r, 0, Math.sin(a) * r];
      const tint = FLAVOURS[i % FLAVOURS.length]!;
      const shrink = (p: Vec3, t: number) => wobble([p[0] * 0.55, p[1] * 0.55, p[2] * 0.55], t, i);
      add(right, [at[0] + 0.12, 0, at[2]], i, tint, shrink);
      add(slice, at, i, tint, shrink);
      add(rest, [at[0] - 0.12, 0, at[2]], i, tint, shrink);
    }
  },
};
(scenes[query.get("scene") ?? "pudding"] ?? scenes.pudding!)();

const tools: Record<string, (t: number) => ToolVisual> = {
  none: () => ({ type: "none" }),
  hammer: () => ({ type: "hammer", position: [number("tx", 0.4), number("ty", 1.35), number("tz", 0.2)], swing: number("swing", 1) }),
  spatula: () => ({ type: "spatula", position: [number("tx", 1.5), number("ty", 0.01), number("tz", 1)], yaw: number("yaw", 0.6) }),
};
const tool = tools[query.get("tool") ?? "none"] ?? tools.none!;

const azimuth = (number("az", 0) * Math.PI) / 180;
const elevation = (number("el", 22) * Math.PI) / 180;
const distance = number("dist", 7);
const look = number("look", 0.55);
function placeCamera(): void {
  stage.camera.position.set(
    Math.sin(azimuth) * Math.cos(elevation) * distance + number("cx", 0),
    look + Math.sin(elevation) * distance,
    Math.cos(azimuth) * Math.cos(elevation) * distance + number("cz", 0));
  stage.camera.lookAt(number("cx", 0), look, number("cz", 0));
}

const resize = () => stage.resize(innerWidth, innerHeight, number("dpr", devicePixelRatio));
addEventListener("resize", resize);
resize();
placeCamera();

const splashAmount = number("splash", 0);
if (splashAmount > 0) {
  stage.splash([0.3, 0.9, 0.6], [0.4, 0.5, 1], splashAmount, flavour);
  for (let i = 0; i < 240; i++) stage.render(1 / 60);
}

function showGadgets(): void {
  const radius = number("hole", 0);
  stage.setHole(radius > 0 ? { center: [number("hx", 1.75), number("hy", 1.25), number("hz", 0.2)], radius, feeding: number("feeding", 0) } : null);
  stage.setGrinder(query.has("grinder") ? { position: GRINDER.place, turn: number("turn", 0.3), load: number("load", 0), presence: number("grinder", 1) } : null);
  stage.setStone(query.has("stone") ? { position: [number("sx", 0.5), number("sy", 1.3), number("sz", 1.6)], turn: number("turn", 0), power: number("stone", 0) } : null);
}

const frozen = query.has("t") && !query.has("bench");
function frame(t: number, dt: number): void {
  if (!frozen) {
    actors.forEach(({ body, warp }, id) => {
      deform(body, (p) => warp(p, t));
      stage.updateBody(id);
    });
  }
  stage.setTool(tool(t));
  showGadgets();
  stage.render(dt);
}

let last = performance.now();
function loop(now: number): void {
  frame(now / 1000, (now - last) / 1000);
  last = now;
  requestAnimationFrame(loop);
}

const vertexCount = actors.reduce((sum, a) => sum + a.body.shape.surface.kind.length, 0);
/** Median and 95th percentile per frame: on the CPU, on the GPU by timer query, and wall time with a forced sync. */
async function bench(count: number) {
  const gl = canvas.getContext("webgl2")!;
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const pixel = new Uint8Array(4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const cpu: number[] = [], wall: number[] = [], gpu: number[] = [];
  const WARM_UP = 10;
  for (let i = -WARM_UP; i < count; i++) {
    actors.forEach((_, id) => stage.updateBody(id));
    showGadgets();
    sync();
    const query = gl.createQuery();
    if (timer) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    const start = performance.now();
    stage.render(1 / 60);
    const issued = performance.now() - start;
    if (timer) gl.endQuery(timer.TIME_ELAPSED_EXT);
    sync();
    const finished = performance.now() - start;
    while (timer && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await new Promise((done) => setTimeout(done));
    if (i < 0) continue;
    cpu.push(issued);
    wall.push(finished);
    if (timer) gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
  }
  const summary = (list: number[]) => {
    list.sort((a, b) => a - b);
    return [0.5, 0.95].map((q) => +(list[Math.floor(q * list.length)] ?? 0).toFixed(2));
  };
  return { gpu: summary(gpu), wall: summary(wall), cpu: summary(cpu), size: [canvas.width, canvas.height], vertices: vertexCount, bodies: actors.length };
}
Object.assign(window, { bench, stage });

if (frozen) {
  frame(number("t", 0), number("clock", 1 / 60));
  frame(number("t", 0), 1 / 60);
} else requestAnimationFrame(loop);
