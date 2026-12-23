import * as THREE from "three";
import type { Liquids } from "../liquid";
import { SurfaceKind, type BodyShape, type DeformedSurface } from "../core/types";
import { BakedCube } from "./cube";
import { Cores } from "./cores";
import { HAZARD, LIQUIDS, MEDIA, mediumIndex } from "./flavours";
import { lookThrough } from "./eye";
import { Herd } from "./herd";
import { grainOf, laidOut, mediumUniforms } from "./media";
import { clear, drawsFloats, floatTarget, screenMesh, ScreenPass, screenShader, shader, type Uniforms } from "./passes";
import { Skin } from "./skin";
import { Lights, Spark } from "./lights";
import type { Look } from "./look";
import { see, sight } from "./sight";
import { Governor } from "../app/governor";
import mediumChunk from "./shaders/medium.glsl?raw";
import coreChunk from "./shaders/core.glsl?raw";
import pocketsChunk from "./shaders/pockets.glsl?raw";
import surfaceVertex from "./shaders/air/surface.vert.glsl?raw";
import surfaceFragment from "./shaders/air/surface.frag.glsl?raw";
import roomFragment from "./shaders/air/room.frag.glsl?raw";
import mistFragment from "./shaders/air/mist.frag.glsl?raw";
import worldChunk from "./shaders/air/world.glsl?raw";
import skyChunk from "./shaders/air/sky.glsl?raw";
import skyFragment from "./shaders/air/sky.frag.glsl?raw";
import starVertex from "./shaders/air/star.vert.glsl?raw";
import starFragment from "./shaders/air/star.frag.glsl?raw";
import haloVertex from "./shaders/air/halo.vert.glsl?raw";
import haloFragment from "./shaders/air/halo.frag.glsl?raw";
import lightChunk from "./shaders/air/light.glsl?raw";
import toneChunk from "./shaders/air/tone.glsl?raw";
import jellyFragment from "./shaders/air/jelly.frag.glsl?raw";
import bloomFragment from "./shaders/air/bloom.frag.glsl?raw";
import bloomUpFragment from "./shaders/air/bloomup.frag.glsl?raw";
import developFragment from "./shaders/air/develop.frag.glsl?raw";

/** What the round does to the world. The picture follows it, whoever sets it. */
export interface Mood {
  /** Seconds, for all that moves by itself. */
  clock: number;
  /** 0 to 1: how hard the game is now. */
  heat: number;
  /** 0 to 1: weightless. */
  calm: number;
  /** 1 when gravity comes back, then less. */
  bang: number;
  /** 0 to 1: the world goes dark after a mistake. */
  gloom: number;
  /** Where the eye has gone, in metres. What lies in the plane of the blade stays where it is. */
  readonly eye: THREE.Vector2;
  /** How many metres nearer the eye is. The plane of the blade stays as large as it is. */
  push: number;
  /** The way that the stars seem to make in a frame. */
  readonly streak: THREE.Vector2;
  /** Light thrown into the mist. */
  readonly lit: THREE.Color;
  /** Small lights that jelly catches: the tip of the blade, the last cut, and what the blade has just come over. */
  readonly lamps: readonly { readonly at: THREE.Vector3; readonly color: THREE.Color }[];
  /** Soft light behind the jelly, for a moment. */
  /** Where something has hit the world below, in metres from the middle, and what light that gives. */
  readonly blows: readonly THREE.Vector4[];
  /** Whether pieces that fall sink into the world, instead of falling past it. */
  plunge: boolean;
  /** How many jellies the star would catch now, up to five. Each lights a beam on it. */
  hold: number;
  /** 0 to 1: the last heart beats in the rim of the world. */
  beat: number;
  /** 0 to 1: the rim is gold for a moment. */
  gold: number;
  readonly breaths: readonly { readonly at: THREE.Vector2; reach: number; readonly color: THREE.Color }[];
}

export interface Landing {
  readonly x: number;
  readonly y: number;
  readonly reach: number;
  readonly flavour: string;
}

export interface Sky {
  readonly camera: THREE.PerspectiveCamera;
  readonly mood: Mood;
  /** Pieces that have hit the world since somebody has last taken them out of this list. */
  readonly landings: Landing[];
  /** What is drawn over the picture. */
  readonly lights: Lights;
  /**
   * Waits until the browser has compiled what the first picture needs, without holding up the page, and draws it once. The
   * full jelly takes much longer on Windows, so where that is so the simple one is shown until `change`.
   */
  start(): Promise<void>;
  /** Changes over to the full jelly if that is there by now. The first use can take a moment, so call it when nobody plays. */
  change(): void;
  /** Whether there is a GPU. Without one `render` does nothing. It comes back by itself, with everything in its place, or never. */
  readonly isAlive: boolean;
  /** Whether it stays with the simple jelly, because the GPU was lost over the full one or there is none. */
  readonly isPlain: boolean;
  resize(width: number, height: number, pixelRatio: number): void;
  addBody(id: number, shape: BodyShape, surface: DeformedSurface, look: Look): void;
  /** Its surface has changed. */
  updateBody(id: number): void;
  removeBody(id: number): void;
  /** That hazard does harm from now on. Before that it is dark. */
  wake(jelly: number): void;
  setLiquids(liquids: Liquids): void;
  /** One of the DETAILS, or null to let the frame rate choose. Takes effect at once. */
  setQuality(quality: number | null): void;
  /** Half of the picture in the plane of the blade, in metres. */
  readonly half: THREE.Vector2;
  /** `dt` is real time. The picture gets simpler when `gap`, the seconds since the last one, is too long too often. */
  render(dt: number, gap?: number): void;
  dispose(): void;
}

/** What a quality spends. Nothing here may be baked into a shader, or switching would stall while it compiles. */
interface Detail {
  /** Of the picture in which jelly is drawn, relative to the screen. The blade and the effects always have all of it. */
  readonly scale: number;
  /** Seeds, bubbles and the exact way of a ray. */
  readonly fine: boolean;
  /** Whether jelly behind jelly is drawn. It takes half of the triangles, which cost the same at every scale. */
  readonly deep: boolean;
  /** Whether the surface of liquid has fewer triangles. */
  readonly coarse: boolean;
}

/** From best looking to fastest. */
const DETAILS: readonly Detail[] = [
  { scale: 1, fine: true, deep: true, coarse: false },
  { scale: 0.8, fine: true, deep: true, coarse: false },
  { scale: 0.66, fine: false, deep: true, coarse: false },
  { scale: 0.52, fine: false, deep: false, coarse: true },
  { scale: 0.42, fine: false, deep: false, coarse: true },
];
/** So many milliseconds it waits for the full jelly. If that is not there by then, the simple one is compiled as well, to begin with. */
const SOON = 500;
/** The name of the programs of the full jelly. */
const FULL = "full jelly";
/** If the GPU is lost within so many milliseconds after the change to the full jelly, that was the reason. */
const BLAME = 15_000;
/** Between two looks at whether a program is there. */
const LOOK = 10;
/** Names of GPUs that are none. The processor draws everything there. */
const NO_GPU = /SwiftShader|llvmpipe|softpipe|Basic Render/i;
/** Seconds of late frames until the picture gets simpler. Nobody may play a jerky game for longer. */
const PATIENCE = 0.6;
/** More pixels than this for each one of the page cannot be seen while things fly. */
const MOST_RATIO = 2;
const MOST_PIXELS = 4.2e6;
const LAMPS = 3, BREATHS = 3, HALOS = 14, BLOWS = 8, STARS = 170;
/** Of light behind what is special, see halo.frag.glsl. */
const Halo = { Hazard: 0, Star: 1, Gold: 2, Heart: 3, Breath: 4, Whole: 5, Shard: 6 } as const;
/** How far it shines, in radii. */
const HALO_REACH = 2.6;
/**
 * How much of what the eye does is seen in the jelly. The world far away gets all of it. But the blade cuts as if the eye
 * had not moved, and hazards fly far in front of its plane, so they would be somewhere else than they seem to be.
 */
const FOLLOWS = { drift: 0.12, push: 0.3 } as const;
/** For all jelly at once, so that no buffer has to grow while somebody plays. */
const ROOM = { vertices: 90_000, indices: 540_000 };
/** Weightless, a piece keeps its colour for a moment and then loses it over so many seconds, in steps, because each has to be sent. Its life is this then, and falls to 0. */
const COOLS = { life: 0.5, after: 0.45, over: 1.1, steps: 6 } as const;
/**
 * The life of a fresh piece, and of a hazard that does no harm yet or is broken. 1 is for what is whole and for a hazard
 * that counts. The shaders have ASLEEP and BROKEN as well.
 */
const PIECE = 0.95, ASLEEP = 0.8, BROKEN = 0.6;
/** The light goes out of a jelly that was only nicked, down to this, in so many seconds. */
const NICKED = { life: 0.6, over: 0.3, steps: 5 } as const;
/** Seconds for which a hazard flares up when it begins to count. */
const FLARE = 0.35;
/** What is left of a hazard is gone after so many seconds, or one would fear it once more. */
const CRUMBLES = 0.4;
/** The world below: how large it is, and where its top is, in heights. */
const WORLD = { WORLD_RADIUS: "3.4", WORLD_TOP: "-0.80" };
const NOTHING_IN_FRONT = 100;
/** What is seen from the eye across the picture, and at least so much from side to side. */
const VERTICAL_FOV = 28, MIN_HORIZONTAL_TANGENT = 0.225;
/** The large light stands behind and above. */
const TO_KEY = new THREE.Vector3(-0.42, 0.72, -0.55).normalize();
/** Hazards beat like this, in seconds. */
const BEAT = 0.62;

interface Body {
  readonly position: Float32Array;
  readonly normal: Float32Array;
  /** What light stands behind it, or -1. */
  readonly halo: number;
  readonly isWhole: boolean;
  readonly isNicked: boolean;
  readonly jelly: number;
  /** For each vertex how much life is in it, see COOLS. */
  readonly life: Float32Array;
  /** When it began to count, for a hazard, or infinity. */
  woke: number;
  /** Seconds for which it has been a piece without weight, or a piece of a hazard at all, and nicked. */
  age: number;
  nicked: number;
  readonly flavour: string;
  /** Whether it was above the world in the last picture. */
  flies: boolean;
  /** Nothing is left to be drawn. */
  gone: boolean;
}

/** Everything that shines or must not be touched has a light behind it. */
function haloOf({ hazard, flavour, mould }: Look, isWhole: boolean): number {
  if (hazard) return isWhole ? Halo.Hazard : Halo.Shard;
  if (!isWhole) return -1;
  if (flavour.id === "rainbow") return Halo.Star;
  if (flavour.id === "sunset") return Halo.Gold;
  return mould === "heart" ? Halo.Heart : Halo.Whole;
}

/**
 * How far out each point of a hazard is, 0 on its body and 1 at the tip of its longest thorn, in place of where it is at
 * rest. Broken, it does no more harm and has gone cold.
 */
function tipsOf(rest: Float32Array, isWhole: boolean): Float32Array {
  const out = new Float32Array(rest.length), { x, y, z } = new THREE.Box3().setFromArray(rest).getCenter(new THREE.Vector3());
  const hot = isWhole ? 1 : 0.55;
  let least = Infinity, most = 0;
  for (let i = 0; i < rest.length; i += 3) {
    const far = (out[i] = Math.hypot(rest[i]! - x, rest[i + 1]! - y, rest[i + 2]! - z));
    least = Math.min(least, far);
    most = Math.max(most, far);
  }
  for (let i = 0; i < rest.length; i += 3) out[i] = (hot * (out[i]! - least)) / Math.max(most - least, 1e-3);
  return out;
}

/** Jelly and liquid in front of deep space, seen from `eye` metres before the plane in which the blade moves, whose trail has so many `samples`. `isPlain` tells that the full jelly has been too much here before. */
export function createSky(canvas: HTMLCanvasElement, eye: number, samples: number, isPlain = false): Sky {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, powerPreference: "high-performance" });
  if (!drawsFloats(renderer)) throw new Error("This GPU cannot draw the jelly");
  renderer.autoClear = false;
  const camera = new THREE.PerspectiveCamera(VERTICAL_FOV, 1, 0.2, 60);
  camera.position.set(0, 0, eye);

  const room = new BakedCube(256, roomFragment);
  const mist = new THREE.WebGLRenderTarget(1024, 1024, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
  });
  const clouds = new ScreenPass(mistFragment, {});
  /** What is drawn only once and then looked up. */
  const bake = (): void => {
    room.draw(renderer);
    clouds.draw(renderer, mist);
  };

  const landings: Landing[] = [];
  const mood: Mood = {
    plunge: false, hold: 0, beat: 0, gold: 0, blows: Array.from({ length: BLOWS }, () => new THREE.Vector4(0, 0, 0, 0)),
    clock: 0, heat: 0, calm: 0, bang: 0, gloom: 0, eye: new THREE.Vector2(), push: 0, streak: new THREE.Vector2(), lit: new THREE.Color(0),
    lamps: Array.from({ length: LAMPS }, () => ({ at: new THREE.Vector3(0, 0, 1), color: new THREE.Color(0) })),
    breaths: Array.from({ length: BREATHS }, () => ({ at: new THREE.Vector2(), reach: 1, color: new THREE.Color(0) })),
  };
  const cores = new Cores(), flow = new Skin(LIQUIDS.map(mediumIndex)), herd = new Herd(ROOM), bodies = new Map<number, Body>();
  const jelly = new THREE.Scene();
  jelly.matrixWorldAutoUpdate = false;
  jelly.add(flow.mesh, herd.mesh);
  let liquids: Liquids | null = null, shownLiquid = -1, moved = true, detail = DETAILS[0]!;
  let screen: Parameters<Sky["resize"]> = [1, 1, 1];

  const half = new THREE.Vector2(1, 1), halos = Array.from({ length: HALOS }, () => new THREE.Vector4()), haloLights = halos.map(() => new THREE.Color(0));
  const lights = new Lights(half, samples);
  /** Phones begin a step lower. Nobody can see that at arm's length, and it spares them the first late frames. */
  const governor = new Governor(DETAILS, PATIENCE, matchMedia("(pointer: coarse)").matches ? 1 : 0);
  let isFree = true;
  /** The last time that a hazard woke. All of them beat from there on. */
  let beatFrom = 0;
  const nearest = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter } as const, bytes = { type: THREE.UnsignedByteType } as const;
  const faces = () => floatTarget(1, 1, { depthBuffer: true, count: 2, ...nearest });
  /** The first two faces that a ray meets, and those of the jelly behind them at half the size. */
  const layers = [0, 1].map(() => ({ front: faces(), back: faces() }));
  const behind = floatTarget(1, 1), picture = floatTarget(1, 1, bytes);
  /** From a quarter of the size on. */
  const bloom = Array.from({ length: 4 }, () => floatTarget(1, 1));

  const nothing = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  nothing.needsUpdate = true;

  const shared = {
    ...mediumUniforms,
    uHalf: { value: half }, uDrift: { value: mood.eye }, uStreak: { value: mood.streak }, uLit: { value: mood.lit },
    uClock: { value: 0 }, uHeat: { value: 0 }, uCalm: { value: 0 }, uBang: { value: 0 }, uPulse: { value: 0 }, uPixel: { value: 0.01 },
    uMist: { value: mist.texture }, uHalos: { value: halos }, uHaloLight: { value: haloLights },
    uEnvironment: { value: room.target.texture }, uToKey: { value: TO_KEY }, uRoom: { value: new THREE.Color(1, 1, 1) },
    uGlowAt: { value: mood.lamps.map(({ at }) => at) }, uGlow: { value: mood.lamps.map(({ color }) => color) }, uGlowing: { value: false }, uBlows: { value: mood.blows }, uBlowing: { value: false }, uBeat: { value: 0 }, uGold: { value: 0 }, uHold: { value: 0 }, uPlunge: { value: false }, uPush: { value: 0 },
    uTexture: { value: MEDIA.map((f) => new THREE.Vector4(f.haze, f.bubbles, f.anisotropy, 1)) },
    uAura: { value: bloom[2]!.texture }, uScene: { value: behind.texture }, uFine: { value: true },
    uViewProjection: { value: new THREE.Matrix4() }, uEye: { value: camera.position }, uForward: { value: new THREE.Vector3() },
    uRayX: { value: new THREE.Vector3() }, uRayY: { value: new THREE.Vector3() }, uFocusZ: { value: eye },
  } satisfies Uniforms;

  const add = { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false } as const;
  const backdrop = new THREE.Scene(), space = screenMesh(screenShader(`${worldChunk}\n${skyChunk}\n${skyFragment}`, shared, { BLOWS, ...WORLD }));
  const squares = (vertex: string, fragment: string, count: number, defines: Record<string, number | string> = {}) => {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setDrawRange(0, 6);
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    geometry.instanceCount = count;
    const mesh = new THREE.Mesh(geometry, shader({ vertex, fragment, uniforms: shared, defines, ...add }));
    mesh.frustumCulled = false;
    return mesh;
  };
  const stars = squares(`precision highp float;\n${worldChunk}\n${starVertex}`, starFragment, STARS, WORLD);
  const glows = squares(haloVertex, haloFragment, 0, { HALOS, HAZARD: Halo.Hazard, RAINBOW: Halo.Star, GOLD: Halo.Gold, BREATH: Halo.Breath, WHOLE: Halo.Whole });
  space.renderOrder = -2;
  stars.renderOrder = -1;
  backdrop.add(space, stars, glows);

  const peeling = { ...shared, uPrevious: { value: null as THREE.Texture | null }, uPreviousRest: { value: null as THREE.Texture | null }, uPreviousScale: { value: new THREE.Vector2() }, uTargetSize: { value: new THREE.Vector2() } };
  const surface = (defines: Record<string, number>, side: THREE.Side) => shader({ vertex: surfaceVertex, fragment: `${worldChunk}\n${surfaceFragment}`, uniforms: peeling, defines: { ...WORLD, BURR: MEDIA.indexOf(HAZARD), ASLEEP, BROKEN, ...defines }, side });
  const firstFront = surface({ FRONT: 1 }, THREE.FrontSide), nextFront = surface({ FRONT: 1, BEHIND: 1 }, THREE.FrontSide), nextBack = surface({ BEHIND: 1 }, THREE.BackSide);

  const jellyShader = [lightChunk, toneChunk, mediumChunk, pocketsChunk, coreChunk, jellyFragment].join("\n");
  /** The full jelly, and the simple one that compiles quickly. */
  const [shades, simple] = ([{}, { PLAIN: 1 }] as Record<string, number>[]).map((defines) => layers.map(({ front, back }, i) => new ScreenPass(jellyShader, {
    ...shared, uFrontNormal: { value: front.textures[0] }, uFrontRest: { value: front.textures[1] }, uBackNormal: { value: back.textures[0] }, uBackRest: { value: back.textures[1] },
    // Behind the second layer is only the sky, which cannot be read while it is drawn on. The lights around are enough.
    uScene: { value: i === 0 ? behind.texture : nothing },
  }, { LAMPS, NICKED: NICKED.life, COOLS: COOLS.life, BURR: MEDIA.indexOf(HAZARD), STAR: MEDIA.findIndex(({ id }) => id === "rainbow"), GOLD: MEDIA.findIndex(({ id }) => id === "sunset"), ...(i === 1 ? { BEHIND: 1 } : {}), ...defines }, [cores.block, cores.shares]))) as [ScreenPass[], ScreenPass[]];
  const bloomDown = new ScreenPass(bloomFragment, { uSource: { value: null }, uFirst: { value: false } });
  const bloomUp = new ScreenPass(bloomUpFragment, { uSource: { value: null }, uGain: { value: 0.8 } });
  Object.assign(bloomUp.material, add);
  const develop = new ScreenPass(developFragment, { uSource: { value: picture.texture }, uBloom: { value: bloom[0]!.texture }, uGloom: { value: 0 }, uAspect: { value: 1 } });

  function resize(width: number, height: number, wantedRatio: number): void {
    screen = [width, height, wantedRatio];
    const ratio = Math.min(Math.max(wantedRatio, 1), MOST_RATIO, Math.sqrt(MOST_PIXELS / (width * height)));
    const wide = Math.max(1, Math.round(width * ratio)), high = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== wide || canvas.height !== high) renderer.setSize(wide, high, false);
    Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` });
    camera.aspect = width / height;
    const tangent = Math.max(Math.tan(THREE.MathUtils.degToRad(VERTICAL_FOV / 2)), MIN_HORIZONTAL_TANGENT / camera.aspect);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tangent));
    half.set(eye * tangent * camera.aspect, eye * tangent);

    const w = Math.max(2, Math.round(wide * detail.scale)), h = Math.max(2, Math.round(high * detail.scale)), hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    for (const target of [layers[0]!.front, layers[0]!.back, picture]) target.setSize(w, h);
    for (const target of [layers[1]!.front, layers[1]!.back, behind]) target.setSize(hw, hh);
    bloom.forEach((target, i) => target.setSize(Math.max(1, w >> (i + 2)), Math.max(1, h >> (i + 2))));
    shared.uPixel.value = (2 * half.y) / hh;
    develop.uniforms.uAspect!.value = camera.aspect;
  }

  function placeEye(): void {
    const far = eye - FOLLOWS.push * mood.push, { x, y } = mood.eye.clone().multiplyScalar(FOLLOWS.drift), { uForward, uRayX, uRayY, uViewProjection, uFocusZ } = shared;
    lookThrough(half, camera, x, y, far);
    uForward.value.set(-x / far, -y / far, -1);
    uRayX.value.set(half.x / far, 0, 0);
    uRayY.value.set(0, half.y / far, 0);
    uFocusZ.value = far;
    uViewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  }

  function peel(target: THREE.WebGLRenderTarget, previous: THREE.WebGLRenderTarget | null, material: THREE.Material, empty: number): void {
    peeling.uPrevious.value = previous?.textures[0] ?? null;
    peeling.uPreviousRest.value = previous?.textures[1] ?? null;
    if (previous) peeling.uPreviousScale.value.set(previous.width / target.width, previous.height / target.height);
    peeling.uTargetSize.value.set(target.width, target.height);
    clear(renderer, target, empty);
    jelly.overrideMaterial = material;
    renderer.render(jelly, camera);
  }

  /** From 1 to 0 in so many steps, while `t` goes from 0 to 1. */
  const down = (t: number, steps: number): number => Math.ceil(steps * Math.min(1, Math.max(0, 1 - t))) / steps;

  /** Takes the life out of the pieces while nothing weighs anything, so that one finds what is still whole, and out of broken hazards. */
  function cool(dt: number): void {
    for (const [id, body] of bodies) {
      const { life, halo, isWhole, isNicked } = body, isShard = halo === Halo.Shard;
      if (isWhole || body.gone) continue;
      let now = life[0]!;
      if (isShard) now = BROKEN * down((body.age += dt) / CRUMBLES, 10);
      else if (mood.calm >= 0.3) {
        const left = down(((body.age += dt) - COOLS.after) / COOLS.over, COOLS.steps);
        if (left < 1) now = COOLS.life * left;
      }
      else if (isNicked && now > COOLS.life) now = Math.min(now, PIECE - (PIECE - NICKED.life) * (1 - down((body.nicked += dt) / NICKED.over, NICKED.steps)));
      if (Math.abs(now - life[0]!) < 1e-3) continue;
      setLife(id, body, now);
      if (isShard && now === 0) (body.gone = true), herd.remove(id);
    }
  }

  function setLife(id: number, { life }: Body, to: number): void {
    life.fill(to);
    herd.changeGap(id);
    moved = true;
  }

  /** How high a place of the picture is above the world, in heights, as in world.glsl. */
  function aboveWorld(x: number, y: number): number {
    const { eye: { x: ex, y: ey }, calm, bang } = mood, radius = Number(WORLD.WORLD_RADIUS);
    return Math.hypot((x - 0.12 * ex) / half.y, y / half.y - 0.03 * ey - Number(WORLD.WORLD_TOP) + 0.75 * calm - 0.05 * bang + radius) - radius;
  }

  const middle = new THREE.Vector3();
  /** Finds where everything is on the picture, for the light behind it, for the page, and for the world that it hits. */
  function look(): void {
    let count = 0, hasStar = false;
    sight.count = 0;
    for (const { at, reach, color } of mood.breaths) {
      if (color.r + color.g + color.b < 1e-3) continue;
      haloLights[count]!.copy(color);
      halos[count++]!.set(at.x, at.y, reach, Halo.Breath);
    }
    for (const body of bodies.values()) {
      const { halo, position, isWhole } = body;
      if (body.gone) continue;
      middle.set(0, 0, 0);
      const stride = 3 * Math.max(1, Math.floor(position.length / 3 / 80));
      let many = 0, reach = 0;
      for (let i = 0; i < position.length; i += stride, many++) middle.x += position[i]!, middle.y += position[i + 1]!, middle.z += position[i + 2]!;
      middle.divideScalar(many);
      for (let i = 0; i < position.length; i += stride) reach = Math.max(reach, Math.hypot(position[i]! - middle.x, position[i + 1]! - middle.y));
      const near = eye / (eye - middle.z), x = middle.x * near, y = middle.y * near;
      reach *= near;
      see(x, y, reach, isWhole, halo === Halo.Hazard);
      const flies = aboveWorld(x, y - 0.3 * reach) > 0;
      if (mood.plunge && !isWhole && body.flies && !flies && Math.abs(x) < half.x + reach) landings.push({ x, y, reach, flavour: body.flavour });
      body.flies = flies;
      hasStar ||= halo === Halo.Star;
      if (halo < 0 || halo === Halo.Shard || count === HALOS || (halo === Halo.Whole && mood.calm < 0.02)) continue;
      if (halo === Halo.Hazard) {
        const since = mood.clock - body.woke;
        haloLights[count]!.setRGB(Math.max(0, since / BEAT) % 1, since >= 0 ? Math.max(0, 1 - since / FLARE) : 0, since >= 0 ? 1 : 0);
      }
      halos[count++]!.set(x, y, HALO_REACH * reach, halo);
    }
    if (!hasStar) mood.hold = 0;
    (glows.geometry as THREE.InstancedBufferGeometry).instanceCount = count;
    glows.visible = count > 0;
  }

  function showLiquid(): void {
    if (!liquids || liquids.version === shownLiquid) return;
    const all = liquids, { version, film, thermostat, coarse } = all, start = thermostat ? performance.now() : 0;
    shownLiquid = version;
    cores.update((id) => all.viewOf(id));
    if (film) flow.place(film, true);
    else {
      flow.show(all.drops, bodies.values(), coarse, true);
      thermostat?.drew(performance.now() - start);
    }
  }

  function setMood(): void {
    const { clock, heat, calm, bang, gloom, lamps } = mood;
    shared.uClock.value = clock;
    shared.uHeat.value = heat;
    shared.uCalm.value = calm;
    shared.uBang.value = bang;
    shared.uPulse.value = Math.max(0, (clock - beatFrom) / BEAT) % 1;
    shared.uRoom.value.setRGB(1 - 0.22 * calm, 1 + 0.1 * calm, 1 + 0.18 * calm);
    shared.uGlowing.value = lamps.some(({ color: { r, g, b } }) => r + g + b > 1e-3);
    shared.uBlowing.value = mood.blows.some(({ y, z, w }) => y + z + w > 1e-3);
    shared.uBeat.value = mood.beat;
    shared.uGold.value = mood.gold;
    shared.uHold.value = mood.hold;
    shared.uPlunge.value = mood.plunge;
    shared.uPush.value = mood.push;
    develop.uniforms.uGloom!.value = gloom;
  }

  function apply(step: Detail): void {
    detail = step;
    shared.uFine.value = step.fine;
    if (liquids) liquids.coarse = step.coarse;
    shownLiquid = -1;
    resize(...screen);
  }

  function render(dt: number, gap = dt): void {
    if (!isAlive) return;
    // Late because of the liquid is not late because of the picture.
    if (isFree && governor.watch(gap, liquids?.thermostat?.isOver)) apply(governor.quality);
    showLiquid();
    cool(dt);
    if (moved) {
      herd.update();
      moved = false;
    }
    setMood();
    placeEye();
    look();
    const [first, second] = layers as [typeof layers[0], typeof layers[0]];
    peel(first.front, null, firstFront, NOTHING_IN_FRONT);
    peel(first.back, first.front, nextBack, -NOTHING_IN_FRONT);
    if (detail.deep) {
      peel(second.front, first.back, nextFront, NOTHING_IN_FRONT);
      peel(second.back, second.front, nextBack, -NOTHING_IN_FRONT);
    }
    jelly.overrideMaterial = null;
    renderer.setRenderTarget(behind);
    renderer.render(backdrop, camera);
    const [ahead, beyond] = isFull ? shades : simple;
    if (detail.deep) beyond!.draw(renderer, behind);
    ahead!.draw(renderer, picture);
    let from = picture;
    for (const target of bloom) {
      bloomDown.uniforms.uSource!.value = from.texture;
      bloomDown.uniforms.uFirst!.value = from === picture;
      bloomDown.draw(renderer, target);
      from = target;
    }
    for (let i = bloom.length - 1; i > 0; i--) {
      bloomUp.uniforms.uSource!.value = bloom[i]!.texture;
      bloomUp.draw(renderer, bloom[i - 1]!);
    }
    develop.draw(renderer, null);
    if (lights.prepare()) renderer.render(lights.scene, camera);
  }

  /** The first use of a shader waits until it is compiled. So all are sent off before anything is drawn. */
  function send(drawing: () => void): void {
    const { render: draw } = renderer;
    renderer.render = (scene, view) => {
      const { overrideMaterial } = scene as THREE.Scene, own = new Map<THREE.Mesh, THREE.Mesh["material"]>();
      if (overrideMaterial) (scene as THREE.Scene).traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.material) own.set(mesh, mesh.material), (mesh.material = overrideMaterial);
      });
      renderer.compile(scene, view);
      for (const [mesh, material] of own) mesh.material = material;
    };
    drawing();
    renderer.render = draw;
    renderer.getContext().flush();
  }

  type Program = { readonly name: string; isReady(): boolean };
  const programs = () => [...(renderer.info.programs as unknown as Program[])];
  for (const { material } of shades) material.name = FULL;
  let sent = 0;
  let isAlive = false, isThere = false, isFull = false, fullSince = 0;
  /** Grows when the GPU is lost, so that whoever waited for the one before stops. */
  let life = 0;

  /** Sends what a picture needs, with the full jelly or with the simple one. */
  function sendWith(full: boolean): void {
    // Everything has to be sent, but nothing is there yet to be drawn.
    isAlive = true;
    isFull = full;
    send(() => {
      bake();
      lights.setTrail(new Float32Array(4 * samples), samples);
      render(0);
      renderer.compile(lights.scene, camera);
    });
    isAlive = isFull = false;
  }

  function sendAll(): void {
    sent = performance.now();
    sendWith(!isPlain);
  }

  /** Whoever asks for a program that is not there yet holds up the GPU for all pages, and Chrome ends it after some seconds of that. */
  async function until(list: readonly Program[], patience = Infinity): Promise<boolean> {
    const now = life, gl = renderer.getContext();
    while (!list.every((one) => one.isReady())) {
      if (now !== life || gl.isContextLost() || performance.now() - sent > patience) return false;
      await new Promise((done) => setTimeout(done, LOOK));
    }
    return now === life && !gl.isContextLost();
  }

  async function start(): Promise<void> {
    const now = life, all = programs();
    const isQuick = !isPlain && (await until(all, SOON));
    if (now !== life) return;
    if (!isQuick) {
      if (!isPlain) sendWith(false);
      if (!(await until(programs().filter(({ name }) => name !== FULL)))) return;
    }
    isAlive = true;
    isThere = isFull = isQuick;
    fullSince = performance.now();
    bake();
    warmUp();
    shownLiquid = -1;
    if (!isQuick && !isPlain) void until(all).then((ready) => (isThere = ready));
  }

  function change(): void {
    if (isFull || !isThere || isPlain) return;
    isFull = true;
    fullSince = performance.now();
  }

  const lose = (): void => {
    if (isFull && performance.now() - fullSince < BLAME) isPlain = true;
    life++;
    isAlive = isThere = isFull = false;
  };
  // A phone takes the GPU away from a page that was in the background. three.js sends everything again but what was drawn only once.
  const restore = (): void => {
    sendAll();
    void start();
  };
  canvas.addEventListener("webglcontextlost", lose);
  canvas.addEventListener("webglcontextrestored", restore);

  function warmUp(): void {
    // Without the liquid of the game. Its first picture leaves out numbers of the blocks that three.js must have seen once.
    const given = liquids;
    liquids = null;
    cores.sendAll();
    lights.setTrail(new Float32Array(4 * samples), samples);
    lights.add({ kind: Spark.Ring, x: 0, y: 0, size: 0, life: 1e-3, color: [0, 0, 0] });
    render(0);
    lights.setTrail(new Float32Array(0), 0);
    liquids = given;
  }

  function removeBody(id: number): void {
    if (!bodies.delete(id)) return;
    herd.remove(id);
    cores.remove(id);
    moved = true;
  }

  apply(governor.quality);
  const name = renderer.getContext().getExtension("WEBGL_debug_renderer_info");
  isPlain ||= name !== null && NO_GPU.test(String(renderer.getContext().getParameter(name.UNMASKED_RENDERER_WEBGL)));
  sendAll();

  return {
    camera, mood, landings, lights, half, resize, removeBody, render, start, change,
    get isAlive() {
      return isAlive;
    },
    get isPlain() {
      return isPlain;
    },
    addBody(id, shape, deformed, look) {
      removeBody(id);
      const { flavour, filling, mould, clear: isClear } = look, { kind, indices } = shape.surface, { position, normal } = deformed;
      const whole = grainOf(flavour.pattern, mould);
      // The pocket is only known in straight coordinates.
      const grain = isClear ? { ...whole, taper: 0 } : whole, medium = mediumIndex(look.hazard ? HAZARD : flavour);
      const isWhole = !kind.includes(SurfaceKind.Cut), rest = look.hazard ? tipsOf(shape.surface.rest, isWhole) : laidOut(shape.surface, flavour.pattern, mould, grain);
      const core = filling && mould && !look.hazard ? cores.add(id, mould, grain, filling, medium) : 0;
      const base = core > 0 ? 1025 + 4 * (core - 1) : 1 + 4 * medium;
      const code = Float32Array.from(kind, (k) => (isClear ? -1 : 1) * (base + k));
      const life = new Float32Array(kind.length).fill(look.hazard ? (isWhole ? ASLEEP : BROKEN) : isWhole ? 1 : PIECE);
      shownLiquid = -1;
      herd.add(id, { position, normal, rest, code, gap: life, indices });
      bodies.set(id, { position, normal, halo: haloOf(look, isWhole), isWhole, isNicked: look.isNicked ?? false, jelly: look.jelly ?? -1, life, woke: Infinity, age: 0, nicked: 0, flavour: (filling ?? flavour).id, flies: false, gone: false });
      moved = true;
    },
    updateBody(id) {
      if (bodies.get(id)?.gone !== false) return;
      herd.move(id);
      moved = true;
    },
    wake(jelly) {
      for (const [id, body] of bodies) {
        if (body.jelly !== jelly || body.halo !== Halo.Hazard || body.woke < Infinity) continue;
        body.woke = beatFrom = mood.clock;
        setLife(id, body, 1);
      }
    },
    setLiquids(all) {
      liquids = all;
      all.coarse = detail.coarse;
      shownLiquid = -1;
    },
    setQuality(quality) {
      isFree = quality === null;
      apply(quality === null ? governor.quality : DETAILS[quality]!);
    },
    dispose() {
      lose();
      canvas.removeEventListener("webglcontextlost", lose);
      canvas.removeEventListener("webglcontextrestored", restore);
      herd.dispose();
      lights.dispose();
      for (const mesh of [flow.mesh, space, stars, glows]) mesh.geometry.dispose();
      for (const { material } of [space, stars, glows]) (material as THREE.Material).dispose();
      for (const material of [firstFront, nextFront, nextBack]) material.dispose();
      for (const pass of [...shades, ...simple, clouds, room, bloomDown, bloomUp, develop]) pass.dispose();
      for (const target of [behind, picture, mist, ...bloom, ...layers.flatMap(({ front, back }) => [front, back])]) target.dispose();
      nothing.dispose();
      renderer.dispose();
    },
  };
}
