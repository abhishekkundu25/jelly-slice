import "./field.css";
import { openDevice } from "../gpu/device.ts";
import { createWatch, measure } from "./governor.ts";
import { MOST_JELLIES } from "./layout.ts";
import { createScene, FRAME } from "./scene.ts";

const SLAM = { speed: 34, strength: 17, range: 90 };
/** What the pointer sends out on its way, once per this distance on the table. */
const RIPPLE = { speed: 26, range: 11 }, RIPPLE_GAP = 1.1;
const RIPPLE_STRENGTH = { least: 3, most: 8, perSpeed: 0.25 };
/** Height at which the pointer meets the jellies. */
const TOUCH_HEIGHT = 0.6;
const FEWEST = 50;
const MOST_PIXELS = 2;

const canvas = document.querySelector<HTMLCanvasElement>("#picture")!;
const panel = document.querySelector<HTMLElement>("#panel")!;
const slider = document.querySelector<HTMLInputElement>("#count")!;
const auto = document.querySelector<HTMLButtonElement>("#auto")!;
const again = document.querySelector<HTMLButtonElement>("#drop")!;
const status = document.querySelector<HTMLElement>("#status")!;

/** The slider goes by ratios, so that small fields can be chosen as well as large ones. */
const countAt = (x: number) => Math.round(FEWEST * (MOST_JELLIES / FEWEST) ** x);
const placeOf = (count: number) => Math.log(count / FEWEST) / Math.log(MOST_JELLIES / FEWEST);
const number = new Intl.NumberFormat("en");

function stop(message: string): never {
  document.body.className = "is-stuck";
  status.textContent = message;
  throw new Error(message);
}

const device = await openDevice().catch(() =>
  stop("This field needs WebGPU on a real graphics chip. Open it in a current Chrome, Edge or Safari. The single jelly on the main page runs without it."));
device.lost.then(({ reason }) => reason !== "destroyed" && stop("The graphics chip gave up on the field. Reload the page to start again."));

const context = canvas.getContext("webgpu")!;
const format = navigator.gpu.getPreferredCanvasFormat();
context.configure({ device, format, alphaMode: "opaque" });
const fit = () => {
  const pixels = Math.min(devicePixelRatio, MOST_PIXELS);
  canvas.width = Math.max(1, Math.round(innerWidth * pixels));
  canvas.height = Math.max(1, Math.round(innerHeight * pixels));
};
fit();
const aspect = () => canvas.width / canvas.height;

const scene = await createScene(device, format, aspect());
const trial = device.createTexture({ size: [canvas.width, canvas.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT });
let limit = await measure(device, scene, trial);
trial.destroy();
scene.wanted = limit;
slider.value = String(placeOf(limit));

let laidOut = aspect();
addEventListener("resize", () => {
  fit();
  // Only another shape of the window shows parts of the table without jelly.
  if (Math.abs(aspect() / laidOut - 1) < 0.15) return;
  laidOut = aspect();
  scene.camera.goal = 0;
  scene.camera.update(10, laidOut);
  scene.layOut();
});

const setAuto = (on: boolean) => {
  auto.ariaPressed = String(on);
  if (!on) return;
  scene.wanted = limit;
  slider.value = String(placeOf(limit));
};
slider.addEventListener("input", () => {
  setAuto(false);
  scene.wanted = countAt(+slider.value);
});
auto.addEventListener("click", () => setAuto(true));
again.addEventListener("click", () => scene.dropAll());

const tablePoint = ({ clientX, clientY }: PointerEvent) =>
  scene.camera.pointAt((2 * clientX) / innerWidth - 1, 1 - (2 * clientY) / innerHeight, TOUCH_HEIGHT);
let last: { x: number; z: number; time: number } | undefined;
canvas.addEventListener("pointerdown", (event) => {
  const point = tablePoint(event);
  if (!point) return;
  scene.send({ x: point[0], z: point[2], ...SLAM });
  scene.camera.jolt(0.05);
});
canvas.addEventListener("pointermove", (event) => {
  const point = tablePoint(event), time = event.timeStamp / 1000;
  if (!point) return;
  const [x, , z] = point;
  last ??= { x, z, time };
  const way = Math.hypot(x - last.x, z - last.z);
  if (way < RIPPLE_GAP) return;
  const { least, most, perSpeed } = RIPPLE_STRENGTH;
  // A pointer that rested before it moved is as fast as its last stretch, not slower.
  const speed = way / Math.min(Math.max(time - last.time, 0.004), 0.1);
  scene.send({ x, z, ...RIPPLE, strength: Math.min(most, least + perSpeed * speed) });
  last = { x, z, time };
});
canvas.addEventListener("pointerleave", () => (last = undefined));
canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  scene.camera.goal = Math.min(1, Math.max(0, scene.camera.goal - event.deltaY * 0.0015));
}, { passive: false });

const watch = createWatch();
let running = true, before = performance.now(), told = 0, waiting = 0;

function frame(now: number): void {
  if (running) requestAnimationFrame(frame);
  // Screens that refresh more often get every second picture. A GPU that lags behind gets no more work.
  if (now - before < 1000 * FRAME - 3 || waiting > 1) return;
  const seconds = (now - before) / 1000;
  before = now;
  const factor = watch.frame(seconds);
  if (factor < 1 && auto.ariaPressed === "true") {
    limit = Math.max(FEWEST, Math.round(limit * factor));
    setAuto(true);
  }
  scene.camera.update(Math.min(seconds, 0.05), aspect());
  const encoder = device.createCommandEncoder();
  scene.step(encoder);
  scene.draw(encoder, context.getCurrentTexture());
  device.queue.submit([encoder.finish()]);
  waiting++;
  void device.queue.onSubmittedWorkDone().then(() => waiting--);
  if (now - told > 500) {
    told = now;
    status.textContent = `${number.format(scene.shown)} jellies · ${number.format(scene.cells)} cells · ${Math.round(watch.rate)} fps · each is simulated alone, they do not touch each other`;
  }
}

panel.hidden = false;
document.body.className = "is-ready";
requestAnimationFrame(frame);

/** For bench/gpu-field.mjs. */
const probe = { device, format, scene, createScene, halt: () => (running = false) };
declare global {
  interface Window { field: typeof probe }
}
window.field = probe;
