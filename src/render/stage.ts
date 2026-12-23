import * as THREE from "three";
import type { BodyShape, DeformedSurface, MouldId, Vec3 } from "../core/types";
import { Cores, MOST_CORES, MOST_ON_TABLE } from "./cores";
import { Debris } from "./debris";
import { bakeStone, createRoom, TO_KEY } from "./environment";
import type { Liquids } from "../liquid";
import { thicknessOf } from "../liquid/kinds";
import { Puddle } from "../liquid/puddle";
import { Skin } from "./skin";
import { LIQUIDS, MEDIA, juiceIndex, mediumIndex, type Flavour } from "./flavours";
import { Hole, type HoleVisual } from "./hole";
import type { GrinderVisual } from "./grinder";
import { Herd } from "./herd";
import { alike } from "./alike";
import { areaOf } from "./area";
import { grainOf, intoGrain, mediumUniforms } from "./media";
import { LightMaps, type Bounds, type LightDetail } from "./lightmaps";
import { Pool } from "./pool";
import { clear, floatTarget, screenMesh, ScreenPass, screenShader, shader, type Uniforms } from "./passes";
import { Guide, Pane, PaneSize } from "./window";
import { Seams } from "../geometry/seams";
import { TimeStone, type StoneVisual } from "./timestone";
import { Tools, type ToolVisual } from "./tools";
import mediumChunk from "./shaders/medium.glsl?raw";
import coreChunk from "./shaders/core.glsl?raw";
import pocketsChunk from "./shaders/pockets.glsl?raw";
import opticsChunk from "./shaders/optics.glsl?raw";
import tableOnlyChunk from "./shaders/table.glsl?raw";
import puddleChunk from "./shaders/puddle.glsl?raw";
import tableVertex from "./shaders/table.vert.glsl?raw";
import tableFragment from "./shaders/table.frag.glsl?raw";
import mirrorVertex from "./shaders/mirror.vert.glsl?raw";
import mirrorFragment from "./shaders/mirror.frag.glsl?raw";
import surfaceVertex from "./shaders/surface.vert.glsl?raw";
import surfaceFragment from "./shaders/surface.frag.glsl?raw";
import jellyFragment from "./shaders/jelly.frag.glsl?raw";
import liquidFragment from "./shaders/liquid.frag.glsl?raw";
import backdropFragment from "./shaders/backdrop.frag.glsl?raw";
import facesFragment from "./shaders/faces.frag.glsl?raw";
import solidVertex from "./shaders/solid.vert.glsl?raw";
import solidFragment from "./shaders/solid.frag.glsl?raw";
import pictureChunk from "./shaders/picture.glsl?raw";
import toolsFragment from "./shaders/tools.frag.glsl?raw";
import enlargeFragment from "./shaders/enlarge.frag.glsl?raw";
import bloomDownFragment from "./shaders/bloomdown.frag.glsl?raw";
import bloomUpFragment from "./shaders/bloomup.frag.glsl?raw";
import mirrorBlurFragment from "./shaders/mirrorblur.frag.glsl?raw";
import focusFragment from "./shaders/focus.frag.glsl?raw";
import lensFragment from "./shaders/lens.frag.glsl?raw";
import gradeFragment from "./shaders/grade.frag.glsl?raw";
import antialiasFragment from "./shaders/antialias.frag.glsl?raw";

const tableChunk = `${opticsChunk}\n${tableOnlyChunk}`;

/** From best looking to fastest. */
export type Quality = "high" | "medium" | "low";

/** What a jelly is made of. */
export interface Look {
  readonly flavour: Flavour;
  /** The liquid in its pocket, if it has one. That can have run out. */
  readonly filling?: Flavour | null;
  /** Whether it is, or was, a jelly with liquid inside, which is clearer than others. */
  readonly clear?: boolean;
  /** What it was made in, which tells where the middle of a fruit is. */
  readonly mould?: MouldId;
  /** Not to be cut. Only the sky shows it. */
  readonly hazard?: boolean;
}

export interface Stage {
  readonly camera: THREE.PerspectiveCamera;
  /** Call it once before the first picture, or that stalls. The browser compiles shaders from `createStage` on, so the later the shorter. */
  warmUp(): void;
  resize(width: number, height: number, pixelRatio: number): void;
  addBody(id: number, shape: BodyShape, surface: DeformedSurface, look: Look): void;
  /** surface buffers changed; upload them */
  updateBody(id: number): void;
  removeBody(id: number): void;
  setTool(tool: ToolVisual): void;
  setHole(hole: HoleVisual | null): void;
  setGrinder(grinder: GrinderVisual | null): void;
  setStone(stone: StoneVisual | null): void;
  /** Takes effect at once. */
  setQuality(quality: Quality): void;
  /** small jelly crumbs and juice drops, purely visual */
  splash(point: Vec3, direction: Vec3, amount: number, flavour: Flavour): void;
  /** what is in jelly, on its way down and on the table; it can change until the next picture */
  setLiquids(liquids: Liquids): void;
  /** clears wet marks and crumbs */
  clearDebris(): void;
  /** Crumbs and drops fly back the way they came, and wet marks dry. Negative seconds run forwards again. */
  rewindDebris(seconds: number): void;
  render(dt: number): void;
  dispose(): void;
}

/** What a quality spends. Nothing here may be baked into a shader, or switching would stall while it compiles. */
interface Detail extends LightDetail {
  /** Jelly that fills the screen costs about 2 ms per million pixels on an M6. */
  maxPixels: number;
  /** Above 1 the browser scales the canvas down, which smooths glossy edges. */
  minPixelRatio: number;
  /** Runs of jelly seen behind each other. */
  layers: number;
  bloomLevels: number;
  /** Size of the mirrored picture relative to the screen. */
  mirror: number;
}

const DETAIL: Record<Quality, Detail> = {
  high: { maxPixels: 4.2e6, minPixelRatio: 1.5, layers: 3, bloomLevels: 5, mirror: 0.5, map: 1024, photons: 640, softPhotons: 160 },
  medium: { maxPixels: 2.3e6, minPixelRatio: 1.25, layers: 3, bloomLevels: 5, mirror: 0.5, map: 768, photons: 448, softPhotons: 128 },
  low: { maxPixels: 1.2e6, minPixelRatio: 1, layers: 2, bloomLevels: 4, mirror: 0.4, map: 512, photons: 288, softPhotons: 96 },
};
const NOTHING_IN_FRONT = 100;
/** Drops and crumbs are tiny, so at true strength they would look like water. Liquids are strong already. */
const DROP = 6, LIQUID_DROP = 1.2;
/** Jelly that stands beside other jelly shows it as it was in the last picture, so a few more settle it. */
const SETTLING = 4;
/** Changes below these cannot be seen: a tool or the machine, the matrix of the camera, the focus. */
const TOOL_TOLERANCE = 5e-5, CAMERA_TOLERANCE = 5e-5, FOCUS_TOLERANCE = 2e-3;
/** The window in which the picture has its full size reaches this many pixels past the jelly and the tools. */
const WINDOW_MARGIN = 28;
/** It grows by this much at most to hold the puddles. What does not fit has half the size, like the table. */
const WORTH = 1.3;
/** Pixels at its border that are there for the sake of others: smoothing an edge reads this far. */
const WINDOW_BORDER = 18;
/** How far mirrorblur.frag reaches, as a part of the height. */
const MIRROR_BLUR = 0.027;
/** Wet marks dry this much faster than time is turned back. */
const DRYING_BACK = 4;
/** Jelly that moves less than this counts as still, like in the timeline of the app. */
const STILL = 5e-4;
const VERTICAL_FOV = 28;
/** At the default distance this much table must fit across, whatever the aspect. */
const MIN_HORIZONTAL_TANGENT = 0.225;

interface Body {
  position: Float32Array;
  normal: Float32Array;
  bounds: THREE.Box3;
  /** Its bounds when it was last seen moving. */
  still: THREE.Box3;
}

interface Layer {
  front: THREE.WebGLRenderTarget;
  back: THREE.WebGLRenderTarget;
  /** Depths of both, see faces.frag.glsl. */
  faces: THREE.WebGLRenderTarget;
  /** This layer shaded over everything behind it. */
  color: THREE.WebGLRenderTarget;
  /** Where on screen the first three are. The colour of the first layer is there too, the others are whole. */
  pane: Pane;
  shade: ScreenPass;
  /** The same where the first three are smaller than the screen. */
  shadePane: ScreenPass;
}

/** What two areas of the screen share. */
function common(a: THREE.Vector4, b: THREE.Vector4): THREE.Vector4 {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return new THREE.Vector4(x, y, Math.max(0, Math.min(a.x + a.z, b.x + b.z) - x), Math.max(0, Math.min(a.y + a.w, b.y + b.w) - y));
}

function tableGeometry(): THREE.BufferGeometry {
  const profile = [[0, 0], [8.94, 0], [8.98, -0.015], [9, -0.05], [9, -0.35], [8.96, -0.39], [0, -0.39]];
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)).reverse(), 160);
}

/** With `sky` there is no table and nothing on it, only jelly and liquid in front of a dark ground. */
export function createStage(canvas: HTMLCanvasElement, { sky = false } = {}): Stage {
  const place: Record<string, number> = sky ? { AIRBORNE: 1 } : {};
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, depth: false, powerPreference: "high-performance" });
  renderer.autoClear = false;
  /** The grinder rises out of the table. */
  const aboveTable = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.001);
  if (!sky) renderer.clippingPlanes = [aboveTable];
  const camera = new THREE.PerspectiveCamera(VERTICAL_FOV, 1, 0.2, 60);
  camera.position.set(0, 2.75, 6.5);
  camera.lookAt(0, 0.55, 0);

  const room = createRoom(renderer);
  const marble = bakeStone(renderer);
  const cores = new Cores(sky ? MOST_CORES : MOST_ON_TABLE);
  const liquidMedia = LIQUIDS.map(mediumIndex);
  const pool = new Pool(renderer, liquidMedia);
  const lights = new LightMaps(renderer, cores, pool);
  const tools = new Tools(room.prefiltered.texture);
  const debris = new Debris();
  const flow = new Skin(liquidMedia);
  let liquids: Liquids | null = null;
  /** The state of the liquid, and of its puddles, in the last picture. */
  let shownLiquid = -1, shownPuddle = -1;
  const seams = new Seams();
  const bodies = new Map<number, Body>();
  const jelly = new THREE.Scene();
  jelly.matrixWorldAutoUpdate = false;
  const herd = new Herd(sky ? { vertices: 90_000, indices: 540_000 } : null);
  jelly.add(debris.mesh, flow.mesh, herd.mesh);

  const nothing = new THREE.DataTexture(new Float32Array([0, 0, 0, NOTHING_IN_FRONT]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  nothing.needsUpdate = true;
  const nothingBehind = new THREE.DataTexture(new Float32Array([0, 0, 0, -NOTHING_IN_FRONT]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
  nothingBehind.needsUpdate = true;

  const shared = {
    uStone: { value: marble.texture },
    uKeyMap: { value: lights.key.texture },
    uAmbientMap: { value: lights.ambient.texture },
    uWetMap: { value: lights.wet.texture },
    uEnvironment: { value: room.cube.texture },
    uSoftEnvironment: { value: room.soft.texture },
    uRegion: { value: lights.region },
    uLightNear: { value: lights.near.texture },
    uLightDepth: { value: lights.depth.texture },
    uToKey: { value: TO_KEY },
    ...mediumUniforms,
    uTexture: { value: MEDIA.map((f) => new THREE.Vector4(f.haze, f.bubbles, f.anisotropy, LIQUIDS.includes(f) ? LIQUID_DROP : DROP)) },
    uEye: { value: new THREE.Vector3() },
    uForward: { value: new THREE.Vector3() },
    uRayX: { value: new THREE.Vector3() },
    uRayY: { value: new THREE.Vector3() },
    uClip: { value: new THREE.Vector2(camera.near, camera.far) },
    uFocusZ: { value: 7 },
    uFocusShift: { value: 0 },
    uAperture: { value: 0.022 },
    uViewProjection: { value: new THREE.Matrix4() },
    uOpaqueDepth: { value: null as THREE.Texture | null },
    uFrontNormal: { value: null as THREE.Texture | null },
    uMirror: { value: null as THREE.Texture | null },
    uMirrorSoft: { value: null as THREE.Texture | null },
    uTargetSize: { value: new THREE.Vector2() },
    uAspect: { value: 1 },
    uToolPresent: { value: false },
    uGlowAt: { value: [new THREE.Vector3(), new THREE.Vector3()] },
    uGlow: { value: [new THREE.Color(0), new THREE.Color(0)] },
    uGlowing: { value: false },
    uPull: { value: new THREE.Vector4() },
    uPower: { value: 0 },
  } satisfies Uniforms;

  const dryTable = shader({ vertex: tableVertex, fragment: `${tableChunk}\n${tableFragment}`, uniforms: shared });
  const wetTable = shader({
    vertex: tableVertex, fragment: `${tableChunk}\n${puddleChunk}\n${tableFragment}`, uniforms: { ...shared, ...pool.uniforms }, defines: { PUDDLE: 1 },
  });
  const tableMesh = new THREE.Mesh(tableGeometry(), dryTable);
  const backdrop = screenMesh(screenShader(backdropFragment, shared, place));
  backdrop.renderOrder = -1;
  const mipmapped = { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter } as const;
  const depthTexture = () => new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  /** Tools at full size on an empty ground, with the depth of tools and table. */
  const solids = floatTarget(1, 1, { depthBuffer: true, depthTexture: depthTexture() });
  const hiding = new THREE.Scene();
  hiding.add(new THREE.Mesh(tableMesh.geometry, shader({ vertex: solidVertex, fragment: solidFragment, uniforms: {} })));
  const overlay = screenMesh(screenShader(toolsFragment, { uSource: { value: solids.texture } }));
  Object.assign(overlay.material, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
  overlay.renderOrder = 1;
  /** Everything but the jelly. Whatever covers it and stands in focus is drawn into `solids` first. */
  const surroundings = new THREE.Scene();
  surroundings.add(backdrop, overlay);
  if (!sky) surroundings.add(tableMesh);
  const behind = floatTarget(1, 1, { ...mipmapped, depthBuffer: true, depthTexture: depthTexture() });
  const mirrorMaterial = shader({
    vertex: mirrorVertex, fragment: `${tableChunk}\n${mediumChunk}\n${pocketsChunk}\n${mirrorFragment}`, uniforms: shared, blocks: [cores.block], side: THREE.BackSide,
  });
  const peelUniforms = { ...shared, uTargetSize: { value: new THREE.Vector2() }, uCorner: { value: new THREE.Vector2() }, uPreviousSize: { value: new THREE.Vector2() }, uPreviousCorner: { value: new THREE.Vector2() }, uPrevious: { value: null as THREE.Texture | null }, uPreviousRest: { value: null as THREE.Texture | null } };
  const surface = (defines: Record<string, number>, side: THREE.Side) =>
    shader({ vertex: surfaceVertex, fragment: surfaceFragment, uniforms: peelUniforms, defines: { ...place, ...defines }, side });
  const firstFront = surface({ FRONT: 1 }, THREE.FrontSide);
  const nextFront = surface({ FRONT: 1, BEHIND: 1 }, THREE.FrontSide);
  const nextBack = surface({ BEHIND: 1 }, THREE.BackSide);

  const uReach = { value: new THREE.Vector2(1, 1) };
  /** Where the picture of the first layer lies on screen, and the one before it. */
  const pane = new Pane(), lastPane = new Pane();
  /** The same area at half size, for the layers behind. */
  const innerPane = new Pane();
  const paneSize = new PaneSize();
  const screenSize = new THREE.Vector2(1, 1), innerSize = new THREE.Vector2(1, 1);
  /** For the rays of the first layer, and for those of the layers behind it. */
  const guides = [new Guide(pane), new Guide(innerPane)] as const;
  const everywhere = new THREE.Vector4(1, 1, 0, 0);
  const uSourceFrame = { value: everywhere };
  const uWindow = { value: new THREE.Vector4(0, 0, 1, 1) };
  const uBehind = { value: behind.texture };
  const faces = new ScreenPass(facesFragment, { uFront: { value: null }, uBack: { value: null } });
  const bloom = Array.from({ length: DETAIL.high.bloomLevels }, () => floatTarget(1, 1));
  const bloomDown = new ScreenPass(bloomDownFragment, { uSource: { value: null }, uFirst: { value: false } });
  const bloomUp = new ScreenPass(bloomUpFragment, { uSource: { value: null } });
  bloomUp.material.blending = THREE.CustomBlending;
  bloomUp.material.blendSrc = THREE.OneFactor;
  bloomUp.material.blendDst = THREE.OneFactor;
  const mirrorBlur = new ScreenPass(mirrorBlurFragment, { uSource: { value: null } });
  const focusPass = new ScreenPass(`${pictureChunk}\n${focusFragment}`, { ...shared, uSource: { value: null }, uBehind, uWindow, uFrame: { value: pane.toPane } });
  const lens = new ScreenPass(lensFragment, { uSource: { value: null } });
  const grade = new ScreenPass(gradeFragment, { ...shared, uSourceFrame, uSource: { value: null }, uSoft: { value: null }, uBloom: { value: bloom[0]!.texture }, uWideBloom: { value: bloom[1]!.texture }, uBloomGain: { value: 1 } });
  const enlarge = new ScreenPass(enlargeFragment, { uReach, uSource: { value: null } }, { BEYOND: 1 });
  const antialias = new ScreenPass(antialiasFragment, { ...shared, uReach, uSource: { value: null }, uSourceFrame: { value: pane.toPane } }, { BEYOND: 1 });

  const mirror = floatTarget(1, 1, { depthBuffer: true });
  const mirrorSoft = floatTarget(1, 1);
  const focused = floatTarget(1, 1);
  const soft = floatTarget(1, 1);
  const graded = floatTarget(1, 1);
  const gradedBehind = floatTarget(1, 1);
  shared.uMirror.value = mirror.texture;
  shared.uMirrorSoft.value = mirrorSoft.texture;
  mirrorBlur.uniforms.uSource!.value = mirror.texture;
  lens.uniforms.uSource!.value = focused.texture;

  const jellyShader = [tableChunk, mediumChunk, pocketsChunk, coreChunk, jellyFragment].join("\n");
  let lastPicture = floatTarget(1, 1);
  const layers: Layer[] = Array.from({ length: DETAIL.high.layers }, (_, i) => {
    const uniforms = {
      ...shared,
      uFrontNormal: { value: null }, uFrontRest: { value: null }, uBackNormal: { value: null }, uBackRest: { value: null },
      uFaces: { value: null }, uNextFront: { value: nothing }, uNextBack: { value: nothingBehind }, uPicture: { value: null }, uScene: { value: null },
      ...guides[Math.min(i, 1)]!.uniforms,
      uScreen: { value: i === 0 ? screenSize : innerSize }, uCorner: { value: (i === 0 ? pane : innerPane).corner },
      uTargetCorner: { value: i === 0 ? pane.corner : new THREE.Vector2() },
      uLiquidLater: { value: i === 0 },
    };
    return {
    front: floatTarget(1, 1, { depthBuffer: true, count: 2 }),
    back: floatTarget(1, 1, { depthBuffer: true, count: 2 }),
    faces: floatTarget(1, 1, { format: THREE.RGFormat }),
    color: floatTarget(1, 1, i === 0 ? {} : mipmapped),
    pane: i === 0 ? pane : innerPane,
    shade: new ScreenPass(jellyShader, uniforms, place, [cores.block, cores.shares]),
    shadePane: new ScreenPass(jellyShader, uniforms, { PANE: 1, ...place }, [cores.block, cores.shares]),
    };
  });
  layers.forEach((layer) => {
    const u = layer.shade.uniforms;
    u.uFrontNormal!.value = layer.front.textures[0];
    u.uFrontRest!.value = layer.front.textures[1];
    u.uBackNormal!.value = layer.back.textures[0];
    u.uBackRest!.value = layer.back.textures[1];
    u.uFaces!.value = layer.faces.texture;
  });
  shared.uFrontNormal.value = layers[0]!.front.textures[0]!;
  const [liquidDims, liquidAdds] = [true, false].map((dims) => {
    const pass = new ScreenPass([tableChunk, puddleChunk, liquidFragment].join("\n"), {
      ...shared, ...pool.uniforms, uDims: { value: dims }, uToPane: { value: pane.toPane }, uScene: { value: null },
      uFrontRest: { value: layers[0]!.front.textures[1] }, uBackNormal: { value: layers[0]!.back.textures[0] },
    }, place);
    return Object.assign(pass.material, { blending: THREE.CustomBlending, blendSrc: dims ? THREE.ZeroFactor : THREE.OneFactor, blendDst: dims ? THREE.SrcColorFactor : THREE.OneFactor }), pass;
  }) as [ScreenPass, ScreenPass];

  const hole = new Hole(shared);
  const stone = new TimeStone(shared);

  let bodiesMoved = true;
  let focus: number | null = null;
  let grinder: GrinderVisual | null = null;
  /** Seconds that the wet marks dry on top of the time that passes. */
  let drying = 0;
  let toolsMoved = true;
  /** The tool and the machine when they last moved, and the view of the last picture. */
  let shownTool: ToolVisual = { type: "none" };
  let shownGrinder: GrinderVisual | null = null;
  let shownView: number[] = [], shownFocus: number[] = [];
  /** Pictures still to draw until nothing changes any more. */
  let pending = SETTLING;
  let wasAnimated = false;

  let detail = DETAIL.high;
  let layersInUse: readonly Layer[] = layers;
  let bloomInUse: readonly THREE.WebGLRenderTarget[] = bloom;
  let wanted: Parameters<Stage["resize"]> | null = null;

  function setQuality(quality: Quality): void {
    detail = DETAIL[quality];
    if (liquids) liquids.coarse = isCoarse();
    shownLiquid = -1;
    lights.setDetail(detail);
    layersInUse = layers.slice(0, detail.layers);
    layersInUse.forEach(({ shade }, i) => {
      const next = layersInUse[i + 1];
      shade.uniforms.uScene!.value = (next ? next.color : behind).texture;
      shade.uniforms.uNextFront!.value = next ? next.front.textures[0] : nothing;
      shade.uniforms.uNextBack!.value = next ? next.back.textures[0] : nothingBehind;
    });
    bloomInUse = bloom.slice(0, detail.bloomLevels);
    grade.uniforms.uBloomGain!.value = bloom.length / detail.bloomLevels;
    if (wanted) resize(...wanted);
    toolsMoved = true;
  }

  /** Whether the surface of liquid is simpler as well. */
  const isCoarse = () => detail === DETAIL.low;

  const pixelRatioOf = ({ minPixelRatio, maxPixels }: Detail, width: number, height: number, wantedRatio: number) =>
    Math.min(Math.max(wantedRatio, minPixelRatio), Math.sqrt(maxPixels / (width * height)));

  /**
   * Fits the canvas to the page. A canvas that changes its size waits until the GPU has done all it was asked for,
   * which freezes the page when the GPU is late, and only then is the quality lowered. So the canvas always has the
   * size of the best quality. Lower ones draw in its lower left corner, and the browser enlarges that corner.
   */
  function showOn(width: number, height: number, w: number, h: number): void {
    const best = pixelRatioOf(DETAIL.high, width, height, wanted![2]);
    const wide = Math.max(w, Math.round(width * best)), high = Math.max(h, Math.round(height * best));
    if (canvas.width !== wide || canvas.height !== high) renderer.setSize(wide, high, false);
    // One more pixel to the right and above, since the browser blends neighbours when it enlarges.
    const right = Math.min(w + 1, wide), top = Math.min(h + 1, high);
    renderer.setViewport(0, 0, right, top);
    uReach.value.set(right / w, top / h);
    Object.assign(canvas.style, {
      width: `${width}px`,
      height: `${height}px`,
      transformOrigin: "0 100%",
      transform: w < wide ? `scale(${wide / w}, ${high / h})` : "",
      clipPath: w < wide ? `inset(${100 * (1 - h / high)}% ${100 * (1 - w / wide)}% 0 0)` : "",
    });
  }

  function resize(width: number, height: number, wantedRatio: number): void {
    wanted = [width, height, wantedRatio];
    pending = SETTLING;
    const pixelRatio = pixelRatioOf(detail, width, height, wantedRatio);
    const w = Math.max(1, Math.round(width * pixelRatio));
    const h = Math.max(1, Math.round(height * pixelRatio));
    showOn(width, height, w, h);
    camera.aspect = w / h;
    const tangent = Math.max(Math.tan(THREE.MathUtils.degToRad(VERTICAL_FOV / 2)), MIN_HORIZONTAL_TANGENT / camera.aspect);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tangent));
    camera.updateProjectionMatrix();
    shared.uTargetSize.value.set(Math.ceil(w / 2), Math.ceil(h / 2));
    shared.uAspect.value = w / h;
    screenSize.set(w, h);

    const innerScale = 0.5;
    const iw = Math.ceil(w * innerScale), ih = Math.ceil(h * innerScale);
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    innerSize.set(iw, ih);
    solids.setSize(w, h);
    for (const target of [behind, gradedBehind, ...layers.slice(1).map((l) => l.color)]) target.setSize(iw, ih);
    for (const target of [focused, soft]) target.setSize(hw, hh);
    mirror.setSize(Math.ceil(w * detail.mirror), Math.ceil(h * detail.mirror));
    mirrorSoft.setSize(Math.ceil(mirror.width / 2), Math.ceil(mirror.height / 2));
    bloom.forEach((target, i) => target.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
  }

  function draw(scene: THREE.Scene, target: THREE.WebGLRenderTarget, override: THREE.Material | null = null): void {
    renderer.setRenderTarget(target);
    scene.overrideMaterial = override;
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
  }

  function measure(body: Body): void {
    const { position, bounds } = body;
    const stride = 3 * Math.max(1, Math.floor(position.length / 3 / (sky ? 200 : 1500)));
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < position.length; i += stride) {
      const x = position[i]!, y = position[i + 1]!, z = position[i + 2]!;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    bounds.min.set(x0, y0, z0);
    bounds.max.set(x1, y1, z1);
  }

  const near = (a: THREE.Vector3, b: THREE.Vector3) => Math.abs(a.x - b.x) < STILL && Math.abs(a.y - b.y) < STILL && Math.abs(a.z - b.z) < STILL;

  function jellyMoves(): boolean {
    let moves = false;
    for (const { bounds, still } of bodies.values()) {
      if (near(bounds.min, still.min) && near(bounds.max, still.max)) continue;
      still.copy(bounds);
      moves = true;
    }
    return moves;
  }

  function sceneBounds(): Bounds {
    const all = new THREE.Box3();
    for (const body of bodies.values()) all.union(body.bounds);
    if (all.isEmpty()) all.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
    return all;
  }

  function updateCamera(bounds: Bounds): void {
    camera.updateMatrixWorld();
    const { uEye, uForward, uRayX, uRayY, uViewProjection, uFocusZ, uFocusShift } = shared;
    uEye.value.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(uForward.value);
    const tangent = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    uRayX.value.setFromMatrixColumn(camera.matrixWorld, 0).multiplyScalar(tangent * camera.aspect);
    uRayY.value.setFromMatrixColumn(camera.matrixWorld, 1).multiplyScalar(tangent);
    uViewProjection.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    const centre = bounds.min.clone().add(bounds.max).multiplyScalar(0.5);
    const size = Math.min(bounds.max.clone().sub(bounds.min).length(), 3);
    uFocusZ.value = Math.max(centre.sub(uEye.value).dot(uForward.value), 1);
    const wanted = uFocusZ.value - 0.22 * size;
    focus = focus === null ? wanted : focus + (wanted - focus) * 0.12;
    uFocusShift.value = focus - uFocusZ.value;
  }

  function updateGlow(jellyCentre: THREE.Vector3): void {
    if (hole.visual) shared.uGlowAt.value[0]!.set(...hole.visual.center);
    if (stone.visual) shared.uGlowAt.value[1]!.set(...stone.visual.position);
    hole.glow(shared.uGlow.value[0]!);
    stone.glow(shared.uGlow.value[1]!);
    tools.lights.forEach((light, i) => {
      light.position.copy(shared.uGlowAt.value[i]!);
      light.color.copy(shared.uGlow.value[i]!);
      light.intensity = Math.PI;
    });
    shared.uGlowing.value = hole.visual !== null || stone.visual !== null;
    shared.uPower.value = stone.power;
    shared.uPull.value.set(jellyCentre.x, jellyCentre.z, (-(stone.visual?.turn ?? 0) * 0.075) % 1, stone.power);
  }

  /** Where everything is that stands on the table or above it. */
  function* things(): Iterable<THREE.Box3> {
    yield* jellies();
    yield* tools.boxes();
  }

  function* jellies(): Iterable<THREE.Box3> {
    for (const { bounds } of bodies.values()) yield bounds;
    if (!debris.bounds.isEmpty()) yield debris.bounds;
    if (!flow.bounds.isEmpty()) yield flow.bounds;
  }

  function guideRays(): void {
    const { x, y } = screenSize, jellyArea = areaOf(jellies(), shared.uViewProjection.value, x, y, WINDOW_MARGIN);
    for (const guide of guides) guide.point(shared.uViewProjection.value, jellyArea, screenSize, lastPane, innerPane);
  }

  function drawMirror(): void {
    clear(renderer, mirror, 0);
    draw(jelly, mirror, mirrorMaterial);
    if (tools.present) {
      tools.scene.scale.y = -1;
      aboveTable.normal.y = -1;
      draw(tools.scene, mirror);
      aboveTable.normal.y = 1;
      tools.scene.scale.y = 1;
    }
    const { width, height } = mirrorSoft;
    const boxes = [...things()].map(({ min, max }) => new THREE.Box3(new THREE.Vector3(min.x, -max.y, min.z), new THREE.Vector3(max.x, -min.y, max.z)));
    clear(renderer, mirrorSoft, 0);
    mirrorBlur.draw(renderer, mirrorSoft, areaOf(boxes, shared.uViewProjection.value, width, height, Math.ceil(MIRROR_BLUR * height) + 4));
  }

  function drawBehind(): void {
    // The hole and the stone look up depths too.
    const exact = tools.present || hole.visual !== null || stone.visual !== null;
    if (exact) {
      clear(renderer, solids, 0);
      draw(hiding, solids);
      if (tools.present) draw(tools.scene, solids);
    }
    shared.uOpaqueDepth.value = null;
    overlay.visible = tools.present;
    tableMesh.material = pool.present ? wetTable : dryTable;
    clear(renderer, behind, 1);
    draw(surroundings, behind);
    shared.uOpaqueDepth.value = (exact ? solids : behind).depthTexture;
  }

  /** The part of the screen that needs its full size, or null for all of it. */
  function findWindow(): THREE.Vector4 | null {
    // Bent light and sparks can be anywhere.
    if (hole.visual || stone.visual) return null;
    const areaWith = (boxes: Iterable<THREE.Box3>) => areaOf(boxes, shared.uViewProjection.value, screenSize.x, screenSize.y, WINDOW_MARGIN);
    const area = areaWith(things());
    if (!area || !pool.present) return area;
    const wide = areaWith([...things(), pool.bounds]);
    return wide && wide.z * wide.w < WORTH * area.z * area.w ? wide : area;
  }

  /** `previous` lies in the pane `before`. */
  function peel(layer: Layer, target: THREE.WebGLRenderTarget, previous: THREE.WebGLRenderTarget | null, before: Pane, material: THREE.Material, empty: number): void {
    const { uPrevious, uPreviousRest, uTargetSize, uCorner, uPreviousSize, uPreviousCorner } = peelUniforms;
    uPrevious.value = previous ? previous.textures[0]! : null;
    uPreviousRest.value = previous ? previous.textures[1]! : null;
    uTargetSize.value.copy(layer.pane.screen);
    uCorner.value.copy(layer.pane.corner);
    uPreviousSize.value.copy(before.screen);
    uPreviousCorner.value.copy(before.corner);
    layer.pane.open(target);
    clear(renderer, target, empty);
    draw(jelly, target, material);
  }

  function placePanes(area: THREE.Vector4 | null): void {
    lastPane.copy(pane);
    // Beside a tool the jelly takes so long to shade that a pane saves nothing that can be measured.
    const corner = paneSize.fit(tools.present ? null : area, screenSize);
    pane.place(screenSize, corner, paneSize.size);
    innerPane.place(innerSize, corner, paneSize.size, 0.5);
  }

  function drawFaces({ front, back, faces: target, pane: layerPane }: Layer): void {
    faces.uniforms.uFront!.value = front.textures[0];
    faces.uniforms.uBack!.value = back.textures[0];
    layerPane.open(target);
    faces.draw(renderer, target);
  }

  function drawJelly(area: THREE.Vector4 | null): void {
    let previous: THREE.WebGLRenderTarget | null = null, before = pane;
    for (const layer of layersInUse) {
      peel(layer, layer.front, previous, before, previous ? nextFront : firstFront, NOTHING_IN_FRONT);
      peel(layer, layer.back, layer.front, layer.pane, nextBack, -NOTHING_IN_FRONT);
      previous = layer.back;
      before = layer.pane;
      drawFaces(layer);
    }
    [lastPicture, layers[0]!.color] = [layers[0]!.color, lastPicture];
    pane.open(layers[0]!.color);
    const whole = pane.whole && lastPane.whole;
    for (const layer of layersInUse.toReversed()) {
      layer.shade.uniforms.uPicture!.value = lastPicture.texture;
      (whole ? layer.shade : layer.shadePane).draw(renderer, layer.color, layer === layers[0] && area ? pane.inside(area) : null);
    }
  }

  /** Draws puddles and loose liquid over the jelly, `area` being the part of the screen that is drawn at all. */
  function drawLiquid(area: THREE.Vector4 | null): void {
    const boxes = [pool.bounds, flow.bounds].filter((box) => !box.isEmpty());
    if (boxes.length === 0) return;
    const { x, y } = screenSize, wet = areaOf(boxes, shared.uViewProjection.value, x, y, 2);
    const part = wet && pane.inside(area ? common(wet, area) : wet);
    for (const pass of [liquidDims, liquidAdds]) {
      pass.uniforms.uScene!.value = layers[0]!.shade.uniforms.uScene!.value;
      pass.draw(renderer, layers[0]!.color, part);
    }
  }

  function develop(area: THREE.Vector4 | null): void {
    const picture = layers[0]!.color.texture;
    const { x: width, y: height } = screenSize;
    const { x, y, z, w } = area ?? new THREE.Vector4(0, 0, width, height);
    // The reads at the border blend with what is beyond it, but beyond the screen there is nothing.
    uWindow.value.set(
      x === 0 ? -1 : (x + 4) / width, y === 0 ? -1 : (y + 4) / height,
      x + z === width ? 2 : (x + z - 4) / width, y + w === height ? 2 : (y + w - 4) / height,
    );
    focusPass.uniforms.uSource!.value = picture;
    focusPass.draw(renderer, focused);
    lens.draw(renderer, soft);
    bloomInUse.forEach((target, i) => {
      bloomDown.uniforms.uSource!.value = (i === 0 ? focused : bloom[i - 1]!).texture;
      bloomDown.uniforms.uFirst!.value = i === 0;
      bloomDown.draw(renderer, target);
    });
    for (let i = bloomInUse.length - 1; i > 1; i--) {
      bloomUp.uniforms.uSource!.value = bloom[i]!.texture;
      bloomUp.draw(renderer, bloom[i - 1]!);
    }
    grade.uniforms.uSoft!.value = soft.texture;
    if (area) {
      grade.uniforms.uSource!.value = behind.texture;
      uSourceFrame.value = everywhere;
      grade.draw(renderer, gradedBehind);
      enlarge.uniforms.uSource!.value = gradedBehind.texture;
      const { x, y, z, w } = inset(area), { width: wide, height: high } = canvas;
      // The antialiased window goes over the middle.
      for (const [left, low, right, top] of [[0, 0, wide, y], [0, y + w, wide, high], [0, y, x, y + w], [x + z, y, wide, y + w]] as const)
        if (right > left && top > low) enlarge.draw(renderer, null, new THREE.Vector4(left, low, right - left, top - low));
    }
    grade.uniforms.uSource!.value = picture;
    uSourceFrame.value = pane.toPane;
    pane.open(graded);
    grade.draw(renderer, graded, area && pane.inside(area));
    antialias.uniforms.uSource!.value = graded.texture;
    antialias.draw(renderer, null, area && beyond(inset(area)));
  }

  /** The window without its border, except where that is the border of the screen. */
  function inset({ x, y, z, w }: THREE.Vector4): THREE.Vector4 {
    const left = x === 0 ? 0 : x + WINDOW_BORDER, low = y === 0 ? 0 : y + WINDOW_BORDER;
    const right = x + z === screenSize.x ? x + z : x + z - WINDOW_BORDER, high = y + w === screenSize.y ? y + w : y + w - WINDOW_BORDER;
    return new THREE.Vector4(left, low, Math.max(right - left, 0), Math.max(high - low, 0));
  }

  /** Where the area ends with the picture, the pixels beyond it belong to it as well. */
  function beyond(area: THREE.Vector4): THREE.Vector4 {
    if (area.x + area.z === screenSize.x) area.z++;
    if (area.y + area.w === screenSize.y) area.w++;
    return area;
  }

  function removeBody(id: number): void {
    const body = bodies.get(id);
    if (!body) return;
    herd.remove(id);
    bodies.delete(id);
    seams.remove(id);
    cores.remove(id);
    bodiesMoved = true;
  }

  /** Whether the picture would differ from the last one, apart from the film on the table. */
  function looksDifferent(moved: boolean, swaying: boolean): boolean {
    // Those two never rest.
    const animated = hole.visual !== null || stone.visual !== null;
    const view = shared.uViewProjection.value.elements, focusNow = [shared.uFocusZ.value, shared.uFocusShift.value];
    const same = !moved && !swaying && !animated && !wasAnimated && alike(view, shownView, CAMERA_TOLERANCE) && alike(focusNow, shownFocus, FOCUS_TOLERANCE);
    wasAnimated = animated;
    if (same) return false;
    shownView = [...view];
    shownFocus = focusNow;
    return true;
  }

  /** Returns whether anything on its way down has changed, and whether a puddle has. Those cast no shadow, nor does a level. */
  function showLiquid(): [falls: boolean, pours: boolean] {
    const { version, film, pool: puddle, thermostat, coarse } = liquids!, start = thermostat ? performance.now() : 0;
    shownLiquid = version;
    cores.update((id) => liquids!.viewOf(id));
    const pours = puddle.version !== shownPuddle;
    shownPuddle = puddle.version;
    if (pours) pool.show(puddle.chart);
    const falls = film ? flow.place(film, sky) : flow.show(liquids!.drops, bodies.values(), coarse, sky);
    if (!film) thermostat?.drew(performance.now() - start);
    return [falls, pours];
  }

  function render(dt: number): void {
    const flows = liquids !== null && liquids.version !== shownLiquid;
    debris.update(Math.min(dt, 0.05), jellyMoves() || flows);
    const [falls, pours] = flows ? showLiquid() : [false, false];
    const moved = [falls, bodiesMoved, toolsMoved, debris.changed].includes(true);
    toolsMoved = debris.changed = false;
    tools.grinder.set(grinder, dt);
    if (bodiesMoved) {
      if (!sky) for (const id of seams.update()) herd.changeGap(id);
      herd.update();
      bodiesMoved = false;
    }
    const bounds = sceneBounds();
    shared.uToolPresent.value = tools.present;
    updateCamera(bounds);
    const jellyCentre = bounds.min.clone().add(bounds.max).multiplyScalar(0.5);
    updateGlow(jellyCentre);
    if (moved && !sky) {
      const lit = new THREE.Box3(bounds.min, bounds.max);
      tools.grinder.extend(lit);
      // The bounds are taken from a part of the vertices. Of a tool in the hand the height is not known.
      const top = tools.inHand ? Infinity : Math.max(lit.max.y + 0.05, debris.top, flow.bounds.max.y);
      lights.cast(jelly, tools.scene, lit, top);
    }
    const dried = !sky && lights.dry(jelly, moved || pours, dt, dt + drying);
    drying = 0;
    if (looksDifferent(moved, flows)) pending = SETTLING;
    else if (dried) pending = Math.max(pending, 1);
    if (pending === 0) return;
    pending--;

    shared.uWetMap.value = lights.wet.texture;
    if (!sky) drawMirror();
    drawBehind();
    const area = findWindow();
    placePanes(area);
    guideRays();
    drawJelly(area);
    drawLiquid(area);
    hole.draw(renderer, layers[0]!.color, dt);
    stone.draw(renderer, layers[0]!.color, jellyCentre);
    develop(area);
  }

  /** Draws everything once, very small. */
  function drawAll(): void {
    // Without the liquid of the game. Its first picture leaves out numbers of the blocks that three.js must have seen once.
    const given = liquids;
    liquids = null;
    if (!sky) {
      hole.visual = { center: [0, 1, 0], radius: 0.3, feeding: 1 };
      stone.visual = { position: [0, 1, 1], turn: 0, power: 1 };
      grinder = { position: [0, 0, 0], turn: 0, load: 0, presence: 1 };
      tools.showAll();
      const drop = new Puddle(LIQUIDS.map(({ id }) => thicknessOf(id)));
      drop.add(0, 0, 0, 0.01, 0.1);
      drop.show();
      pool.show(drop.chart);
    }
    render(0);
    layers[0]!.shadePane.draw(renderer, layers[0]!.color);
    hole.visual = stone.visual = grinder = null;
    tools.set({ type: "none" });
    lights.clearWet();
    pool.show(null);
    focus = null;
    toolsMoved = true;
    liquids = given;
  }

  /** The first use of a shader waits until it is compiled. So all are sent off before anything is drawn. */
  function sendShaders(): void {
    const { render } = renderer;
    renderer.render = (scene, camera) => {
      const { overrideMaterial } = scene as THREE.Scene, own = new Map<THREE.Mesh, THREE.Mesh["material"]>();
      if (overrideMaterial) (scene as THREE.Scene).traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.material) own.set(mesh, mesh.material), (mesh.material = overrideMaterial);
      });
      renderer.compile(scene, camera);
      for (const [mesh, material] of own) mesh.material = material;
    };
    drawAll();
    renderer.render = render;
    renderer.getContext().flush();
  }

  setQuality("high");
  sendShaders();

  return {
    camera,
    warmUp: drawAll,
    resize,
    addBody(id, shape, deformed, { flavour, filling, mould, clear }) {
      removeBody(id);
      const { kind, indices } = shape.surface;
      const whole = grainOf(flavour.pattern, mould);
      // The pocket is only known in straight coordinates.
      const grain = clear ? { ...whole, taper: 0 } : whole;
      const rest = intoGrain(shape.surface.rest, grain);
      const medium = mediumIndex(flavour), core = filling && mould ? cores.add(id, mould, grain, filling, medium) : 0;
      const base = sky && core > 0 ? 1025 + 4 * (core - 1) : 1 + 4 * medium + 128 * core;
      const code = Float32Array.from(kind, (k) => (clear ? -1 : 1) * (base + k));
      shownLiquid = -1;
      // In the sky the sides of a cut part at once.
      const gap = sky ? new Float32Array(kind.length).fill(1) : seams.add(id, shape, deformed);
      herd.add(id, { position: deformed.position, normal: deformed.normal, rest, code, gap, indices });
      const body = { position: deformed.position, normal: deformed.normal, bounds: new THREE.Box3(), still: new THREE.Box3() };
      measure(body);
      bodies.set(id, body);
      bodiesMoved = true;
    },
    updateBody(id) {
      const body = bodies.get(id);
      if (!body) return;
      herd.move(id);
      measure(body);
      bodiesMoved = true;
    },
    removeBody,
    setTool(tool) {
      if (alike(tool, shownTool, TOOL_TOLERANCE)) return;
      shownTool = structuredClone(tool);
      tools.set(tool);
      toolsMoved = true;
    },
    setHole: (visual) => void (hole.visual = visual),
    setGrinder(visual) {
      // It shakes while it works.
      if (alike(visual, shownGrinder, TOOL_TOLERANCE) && !visual?.load) return;
      shownGrinder = structuredClone(visual);
      grinder = visual;
      toolsMoved = true;
    },
    setStone: (visual) => void (stone.visual = visual),
    setQuality,
    splash: (point, direction, amount, flavour) => debris.spawn(point, direction, amount, juiceIndex(flavour)),
    setLiquids(all) {
      liquids = all;
      all.coarse = isCoarse();
      shownLiquid = shownPuddle = -1;
    },
    clearDebris() {
      debris.clear();
      lights.clearWet();
      pending = SETTLING;
    },
    rewindDebris(seconds) {
      debris.rewind(seconds);
      drying += DRYING_BACK * Math.max(seconds, 0);
    },
    render,
    dispose() {
      herd.dispose();
      debris.mesh.geometry.dispose();
      flow.mesh.geometry.dispose();
      for (const mesh of [backdrop, overlay, ...hiding.children as THREE.Mesh[]]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      tableMesh.geometry.dispose();
      for (const material of [dryTable, wetTable, mirrorMaterial, firstFront, nextFront, nextBack]) material.dispose();
      for (const pass of [liquidDims, liquidAdds, faces, enlarge, bloomDown, bloomUp, mirrorBlur, focusPass, lens, grade, antialias, ...layers.flatMap((l) => [l.shade, l.shadePane])]) pass.dispose();
      for (const target of [behind, solids, gradedBehind, lastPicture, mirror, mirrorSoft, focused, soft, graded, marble, room.cube, room.soft, room.prefiltered, ...bloom, ...layers.flatMap((l) => [l.front, l.back, l.faces, l.color])]) target.dispose();
      nothing.dispose();
      nothingBehind.dispose();
      hole.dispose();
      stone.dispose();
      tools.dispose();
      lights.dispose();
      pool.dispose();
      renderer.dispose();
    },
  };
}
