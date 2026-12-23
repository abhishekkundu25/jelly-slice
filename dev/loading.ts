// Takes the pictures of the loading screen out of the renderer. scripts/loading.mjs opens this page and writes what
// `pictures` returns into index.html.
import { MathUtils, Vector3 } from "three";
import { View } from "../src/app/view";
import { FIRST } from "../src/core/first";
import type { BodyState, DeformedSurface, Vec3 } from "../src/core/types";
import { createMould, deformSurface } from "../src/geometry";
import { createPhysics } from "../src/physics";
import { FLAVOURS, type Flavour } from "../src/render/flavours";

/** Places on the pictures are in pixels of a window this high, from its middle. Every window shows the same, scaled. */
const HIGH = 900;
/** What the picture of the table covers: the widest window and the narrowest. */
const TABLE = { width: 2400, height: 1860, scale: 0.6, quality: 0.8 };
/** The renderer blurs by a part of the height of the window. This suits both a phone and a wide window. */
const TABLE_BLUR = 0.65;
/** Pixels of the bear for each one of the window. The renderer itself never draws many more. */
const BEAR = { scale: 1.7, quality: 0.68, margin: 6 };
/** The light that falls through the bear onto the table: how far it reaches from the bear, and how softly it ends. */
const LIGHT = { scale: 0.9, quality: 0.5, left: 30, right: 270, top: -230, bottom: 110, fade: 40 };
/** How many heights of the liquid are written down. In between it moves evenly. */
const LEVELS = 18;
/** The surface of the liquid is drawn flatter than it is, because glass that is full of light hides most of it. */
const FLAT = 0.55;

type Lobe = readonly [middle: Vec3, radii: Vec3];

/**
 * The bear in ellipsoids, as in src/geometry/fields.ts, from the back to the front. The liquid has one edge in each,
 * because one hides the edge in another. The body and the head share theirs.
 */
const EARS: readonly Lobe[] = [[[-0.37, 1.27, -0.04], [0.175, 0.175, 0.14]], [[0.37, 1.27, -0.04], [0.175, 0.175, 0.14]]];
const TORSO: Lobe = [[0, 0.46, -0.04], [0.6, 0.48, 0.52]], HEAD: Lobe = [[0, 0.99, 0], [0.5, 0.39, 0.44]];
const LIMBS: readonly Lobe[] = [
  [[-0.52, 0.6, 0.27], [0.18, 0.165, 0.3]], [[0.52, 0.6, 0.27], [0.18, 0.165, 0.3]],
  [[-0.42, 0.24, 0.6], [0.23, 0.24, 0.22]], [[0.42, 0.24, 0.6], [0.23, 0.24, 0.22]],
];

/** Glass is a jelly without colour. No flavour is, so one is changed before the renderer reads its numbers. */
const glass = FLAVOURS.find(({ id }) => id === "lychee")!;
Object.assign(glass, { absorb: [0.05, 0.03, 0.035], scatter: [0.012, 0.014, 0.015], haze: 0, bubbles: 0, anisotropy: 0.5 });
const sunset = FLAVOURS.find(({ id }) => id === FIRST.flavour)!;

/** Changes to the shaders on their way to the browser. */
const changes = [
  // The loading screen darkens the corners itself, because where they are depends on the window.
  { from: "c *= 1.0 - 0.32 * smoothstep(0.1, 0.95, dot(q, q));", to: "", found: false },
  { from: "return clamp(uAperture", to: "return BLUR * clamp(uAperture", found: false },
  { from: "uniform float uAperture;", to: `uniform float uAperture;\nconst float BLUR = ${new URLSearchParams(location.search).has("table") ? TABLE_BLUR : "1.0"};`, found: false },
];
const { shaderSource } = WebGL2RenderingContext.prototype;
WebGL2RenderingContext.prototype.shaderSource = function (shader, source) {
  for (const change of changes) {
    if (!source.includes(change.from)) continue;
    source = source.replace(change.from, change.to);
    change.found = true;
  }
  shaderSource.call(this, shader, source);
};
const { createStage } = await import("../src/render");

const canvas = document.querySelector("canvas")!;
const stage = createStage(canvas);
for (const { from, found } of changes) if (!found) throw new Error(`No shader has this any more: ${from}`);
/** The game looks at the table like this when it starts. */
new View(stage.camera, canvas);

/** As the first jelly of the game, see `lab.reset` in src/main.ts. */
const bear: BodyState = createPhysics().addBody(createMould(FIRST.mould), [0, 0.01, 0]);
const { length } = bear.shape.surface.rest;
const skin: DeformedSurface = { position: new Float32Array(length), normal: new Float32Array(length) };
deformSurface(bear.shape, bear.position, skin);

function look(width: number, height: number, scale: number): void {
  stage.resize(width, height, scale);
  if (canvas.width < width * scale - 1) throw new Error("The renderer does not draw that many pixels");
  stage.camera.fov = 2 * MathUtils.radToDeg(Math.atan((Math.tan(MathUtils.degToRad(14)) * height) / HIGH));
  stage.camera.updateProjectionMatrix();
}

function draw(flavour: Flavour | null): void {
  stage.removeBody(1);
  stage.clearDebris();
  if (flavour) stage.addBody(1, bear.shape, skin, { flavour, mould: FIRST.mould });
  // Light and focus come to rest over some pictures.
  for (let i = 0; i < 60; i++) stage.render(1 / 60);
}

type Spot = [x: number, y: number];

/** Where a point of the world is, in pixels from the middle of the window. */
function place(x: number, y: number, z: number): Spot {
  const { x: right, y: up } = new Vector3(x, y, z).project(stage.camera);
  return [(right * HIGH * stage.camera.aspect) / 2, (-up * HIGH) / 2];
}

interface Frame { left: number; top: number; width: number; height: number }

/** Cuts a part out of what was drawn last. */
function crop({ left, top, width, height }: Frame, scale: number): CanvasRenderingContext2D {
  const picture = document.createElement("canvas"), context = picture.getContext("2d")!;
  picture.width = Math.round(width * scale);
  picture.height = Math.round(height * scale);
  context.imageSmoothingQuality = "high";
  const dense = canvas.width / canvas.clientWidth;
  const x = (left + canvas.clientWidth / 2) * dense, y = (top + canvas.clientHeight / 2) * dense;
  context.drawImage(canvas, x, y, width * dense, height * dense, 0, 0, picture.width, picture.height);
  return context;
}

/** Keeps only the bear, with one pixel more around it, because its own edge is already blended with the table. */
function cutOut(context: CanvasRenderingContext2D, { left, top }: Frame, scale: number): void {
  const outline = document.createElement("canvas"), pen = outline.getContext("2d")!;
  outline.width = context.canvas.width;
  outline.height = context.canvas.height;
  pen.scale(scale, scale);
  pen.translate(-left, -top);
  pen.lineWidth = 2 / scale;
  pen.lineJoin = "round";
  const { indices } = bear.shape.surface, { position } = skin;
  const path = new Path2D();
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => 3 * indices[i + k]!).map((v) => place(position[v]!, position[v + 1]!, position[v + 2]!)) as [Spot, Spot, Spot];
    // The back of the bear goes around the other way, and would cancel the front.
    if ((b[0] - a[0]) * (c[1] - a[1]) < (b[1] - a[1]) * (c[0] - a[0])) continue;
    path.moveTo(...a);
    path.lineTo(...b);
    path.lineTo(...c);
    path.closePath();
  }
  pen.fill(path, "nonzero");
  pen.stroke(path);
  context.globalCompositeOperation = "destination-in";
  context.drawImage(outline, 0, 0);
}

/** Lets a picture end softly. */
function fadeOut(context: CanvasRenderingContext2D, reach: number): void {
  const { width, height } = context.canvas;
  context.globalCompositeOperation = "destination-in";
  for (const [x, y] of [[width, 0], [0, height]] as const) {
    const ramp = context.createLinearGradient(0, 0, x, y), part = reach / (x + y);
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, soft = `rgb(0 0 0 / ${t * t * (3 - 2 * t)})`;
      ramp.addColorStop(t * part, soft);
      ramp.addColorStop(1 - t * part, soft);
    }
    context.fillStyle = ramp;
    context.fillRect(0, 0, width, height);
  }
}

const webp = (context: CanvasRenderingContext2D, quality: number) => context.canvas.toDataURL("image/webp", quality);
const round = (x: number) => Math.round(10 * x) / 10;

/** Where the surface of the liquid cuts an ellipsoid at a height: its middle, half its width, and how far its edge comes forward. */
function cutAt([[x, y, z], [rx, ry, rz]]: Lobe, height: number) {
  const part = Math.sqrt(Math.max(0, 1 - ((height - y) / ry) ** 2));
  return { x, z, wide: rx * part, deep: rz * part };
}

/** The edge of the liquid in a part of the bear: an ellipse that keeps its size and moves up. */
function edgeOf(part: readonly Lobe[], bottom: number, frame: Frame, highest: number) {
  const [x, y, z] = part[0]![0], { wide, deep } = cutAt(part[0]!, y);
  const [left] = place(x - wide, y, z), [right] = place(x + wide, y, z);
  const flat = (FLAT * (place(x, y, z + deep)[1] - place(x, y, z - deep)[1])) / 2;
  const at = Array.from({ length: LEVELS }, (_, i) => {
    const height = (highest * i) / (LEVELS - 1);
    // Where ellipsoids melt into each other the one in front counts. Beyond both ends the edge moves on.
    const fronts = part.map((one) => {
      const [[, y], [, ry]] = one, inside = MathUtils.clamp(height, y - ry, y + ry), cut = cutAt(one, inside);
      return { y: place(cut.x, height, cut.z + cut.deep)[1], off: Math.abs(height - inside) };
    });
    const least = Math.min(...fronts.map(({ off }) => off));
    return Math.max(...fronts.filter(({ off }) => off === least).map(({ y }) => y)) - flat - frame.top;
  });
  // Nothing is to be seen of an empty one.
  at[0] = Math.max(at[0]!, bottom - frame.top + flat + 4);
  return { x: round((left + right) / 2 - frame.left), wide: round((right - left) / 2), flat: round(flat), at: at.map(round) };
}

function table() {
  const { width, height, scale, quality } = TABLE, frame = { left: -width / 2, top: -height / 2, width, height };
  look(width, height, scale);
  draw(glass);
  return { images: { table: webp(crop(frame, scale), quality) }, frame };
}

function pictures() {
  look(1440, HIGH, BEAR.scale);
  draw(sunset);
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity, highest = 0;
  for (let i = 0; i < length; i += 3) {
    const [x, y] = place(skin.position[i]!, skin.position[i + 1]!, skin.position[i + 2]!);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    highest = Math.max(highest, skin.position[i + 1]!);
  }
  const { margin } = BEAR;
  const frame = { left: Math.floor(left) - margin, top: Math.floor(top) - margin, width: Math.ceil(right - left) + 2 * margin, height: Math.ceil(bottom - top) + 2 * margin };
  const lit = { left: frame.left - LIGHT.left, top: frame.top + frame.height + LIGHT.top, width: 0, height: 0 };
  lit.width = frame.left + frame.width + LIGHT.right - lit.left;
  lit.height = LIGHT.bottom - LIGHT.top;

  const light = crop(lit, LIGHT.scale), jelly = crop(frame, BEAR.scale);
  fadeOut(light, LIGHT.fade * LIGHT.scale);
  cutOut(jelly, frame, BEAR.scale);
  draw(glass);
  const mould = crop(frame, BEAR.scale);
  cutOut(mould, frame, BEAR.scale);
  /** An ellipsoid is seen as an ellipse. */
  const outline = ([[x, y, z], [rx, ry, rz]]: Lobe) => {
    const [cx, cy] = place(x, y, z), { position } = stage.camera, tilt = Math.atan2(position.y - y, position.z - z);
    const size = place(x + 1, y, z)[0] - cx, wide = rx * size, tall = Math.hypot(ry * Math.cos(tilt), rz * Math.sin(tilt)) * size;
    const [left, right, middle] = [cx - wide - frame.left, cx + wide - frame.left, cy - frame.top].map(round), arc = `A${round(wide)} ${round(tall)} 0 0 1`;
    return { left, right, middle, bottom: cy + tall, clip: `M${left} ${middle}${arc} ${right} ${middle}${arc} ${left} ${middle}Z` };
  };
  const head = outline(HEAD), lobe = (one: Lobe) => {
    const { bottom, clip } = outline(one);
    return { ...edgeOf([one], bottom, frame, highest), clip };
  };
  /** An ear goes on down to where the head hides it. */
  const ear = (one: Lobe) => {
    const { left, right, middle } = outline(one), part = lobe(one);
    return { ...part, clip: `${part.clip}M${left} ${middle}H${right}V${head.middle}H${left}Z` };
  };
  // Everything from the middle of the head down is the body, as far as no limb is in front of it.
  const body = { ...edgeOf([TORSO, HEAD], bottom, frame, highest), clip: `${head.clip}M0 ${head.middle}H${frame.width}V${frame.height}H0Z`, body: true };
  return {
    images: { glass: webp(mould, BEAR.quality), jelly: webp(jelly, BEAR.quality), light: webp(light, LIGHT.quality) },
    frame, lit, parts: [...EARS.map(ear), body, ...LIMBS.map(lobe)],
  };
}

Object.assign(window, { pictures, table, look, draw, canvas, flavours: { glass, sunset } });
