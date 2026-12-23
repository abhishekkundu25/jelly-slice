import type { Vec3 } from "../core/types.ts";

/** Unit vector from the table towards the key light, as in src/render/environment.ts. */
const length = Math.hypot(0.56, 0.64, 0.6);
export const TO_KEY: Vec3 = [-0.56 / length, 0.64 / length, -0.6 / length];

const ROOM_SIZE = 256, STONE_SIZE = 1024;
const levelsOf = (size: number) => Math.log2(size) + 1;
/** The last level of the room has 4 texels per side. */
const ROOM_LEVELS = levelsOf(ROOM_SIZE) - 2;

export const NOISE = /* wgsl */ `
fn hash12(p: vec2f) -> f32 {
  var q = fract(p.xyx * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn hash13(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let e = vec2f(0.0, 1.0);
  return mix(
    mix(mix(hash13(i), hash13(i + e.yxx), f.x), mix(hash13(i + e.xyx), hash13(i + e.yyx), f.x), f.y),
    mix(mix(hash13(i + e.xxy), hash13(i + e.yxy), f.x), mix(hash13(i + e.xyy), hash13(i + e.yyy), f.x), f.y), f.z);
}
`;

/** The room of src/render/shaders/environment.frag.glsl, blurred more from level to level. */
const ROOM = /* wgsl */ `
${NOISE}
@group(0) @binding(0) var image: texture_storage_2d_array<rgba16float, write>;
/** Half the angle over which a level blurs, and the number of directions that it averages. */
@group(0) @binding(1) var<uniform> blur: vec2f;
const TO_KEY = vec3f(${TO_KEY.join(", ")});

fn box(p: vec2f, centre: vec2f, halfSize: vec2f, soft: f32) -> f32 {
  let q = abs(p - centre) - halfSize;
  return (1.0 - smoothstep(-soft, soft, q.x)) * (1.0 - smoothstep(-soft, soft, q.y));
}

fn panes(p: vec2f, centre: vec2f, halfSize: vec2f) -> f32 {
  let q = (p - centre) / halfSize;
  let bars = smoothstep(0.035, 0.055, abs(q.x)) * smoothstep(0.03, 0.045, abs(q.y - 0.28));
  return box(p, centre, halfSize, 0.012) * bars;
}

fn room(d: vec3f) -> vec3f {
  let up = d.y;
  let wall = mix(vec3f(0.84, 0.735, 0.61), vec3f(0.86, 0.82, 0.76), smoothstep(-0.05, 0.55, up));
  var color = mix(wall, vec3f(0.86, 0.865, 0.87), smoothstep(0.5, 0.8, up));
  let wallNormal = normalize(vec3f(TO_KEY.x, 0.0, TO_KEY.z));
  let wallRight = vec3f(-wallNormal.z, 0.0, wallNormal.x);
  let facing = dot(d, wallNormal);
  color *= 0.78 + 0.22 * smoothstep(-0.9, 0.9, -facing);
  color *= 1.0 - 0.26 * exp(-pow((up - 0.02) / 0.16, 2.0));
  if (facing > 0.05) {
    let p = vec2f(dot(d, wallRight), d.y) / facing;
    var sky = mix(vec3f(1.0, 0.97, 0.90) * 0.55, vec3f(0.93, 0.97, 1.0), smoothstep(0.35, 1.15, p.y));
    let leaves = noise3(vec3f(p * 5.0, 1.0)) * 0.6 + noise3(vec3f(p * 13.0, 5.0)) * 0.4;
    let garden = smoothstep(-0.10, 0.10, 0.62 + 0.45 * (leaves - 0.5) + 0.12 * sin(p.x * 3.0) - p.y);
    sky = mix(sky, vec3f(0.23, 0.27, 0.18) * (0.35 + 0.9 * leaves), garden * 0.85);
    color += exp(-2.2 * length((p - vec2f(0.0, 0.85)) * vec2f(1.0, 0.75))) * vec3f(0.9, 0.86, 0.8);
    color = mix(color, sky * 30.0, panes(p, vec2f(0.0, 0.86), vec2f(0.40, 0.56)));
    color = mix(color, sky * 13.5, panes(p, vec2f(1.75, 0.86), vec2f(0.40, 0.56)));
  } else if (facing < -0.05) {
    let p = vec2f(dot(d, wallRight), d.y) / -facing;
    color += 0.9 * exp(-1.6 * length(p - vec2f(0.3, 0.9)));
    color = mix(color, vec3f(9.0, 8.7, 8.2), box(p, vec2f(0.3, 0.95), vec2f(0.42, 0.5), 0.05));
  }
  return color;
}

fn directionOf(face: u32, p: vec2f) -> vec3f {
  switch face {
    case 0u: { return vec3f(1.0, -p.y, -p.x); }
    case 1u: { return vec3f(-1.0, -p.y, p.x); }
    case 2u: { return vec3f(p.x, 1.0, p.y); }
    case 3u: { return vec3f(p.x, -1.0, -p.y); }
    case 4u: { return vec3f(p.x, -p.y, 1.0); }
    default: { return vec3f(-p.x, -p.y, -1.0); }
  }
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(image));
  let d = normalize(directionOf(id.z, (vec2f(id.xy) + 0.5) / size * 2.0 - 1.0));
  let side = normalize(cross(d, select(vec3f(0, 1, 0), vec3f(1, 0, 0), abs(d.y) > 0.9)));
  let other = cross(d, side);
  var sum = vec3f(0.0);
  for (var i = 0.0; i < blur.y; i += 1.0) {
    let angle = i * 2.399963;
    let way = blur.x * sqrt((i + 0.5) / blur.y);
    sum += room(normalize(d + way * (cos(angle) * side + sin(angle) * other)));
  }
  textureStore(image, id.xy, id.z, vec4f(sum / blur.y, 1.0));
}
`;

/** The stone of src/render/shaders/stone.frag.glsl. Repeats without a seam. The grain is in the last channel. */
const STONE = /* wgsl */ `
${NOISE}
@group(0) @binding(0) var image: texture_storage_2d<rgba8unorm, write>;

fn tile(uv: vec2f, period: f32, seed: f32) -> f32 {
  let p = uv * period;
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  let s = seed * 17.13;
  let j = (i + 1.0) % period;
  return mix(mix(hash12(i + s), hash12(vec2f(j.x, i.y) + s), f.x), mix(hash12(vec2f(i.x, j.y) + s), hash12(j + s), f.x), f.y);
}

fn fbm(uv: vec2f, first: f32, seed: f32, octaves: i32) -> f32 {
  var sum = 0.0; var amplitude = 0.5; var total = 0.0; var period = first;
  for (var i = 0; i < octaves; i++) {
    sum += amplitude * tile(uv, period, seed + f32(i));
    total += amplitude;
    period *= 2.0;
    amplitude *= 0.55;
  }
  return sum / total;
}

fn vein(uv: vec2f, period: f32, seed: f32, width: f32) -> f32 {
  let warp = vec2f(fbm(uv, 4.0, seed + 5.0, 6), fbm(uv, 4.0, seed + 9.0, 6)) - 0.5;
  return exp(-abs(fbm(fract(uv + warp * 0.16 + 1.0), period, seed, 4) - 0.5) / width);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / ${STONE_SIZE}.0;
  let cloud = fbm(uv, 3.0, 1.0, 7);
  let grain = fbm(uv, 160.0, 21.0, 3);
  let speck = smoothstep(0.80, 0.93, tile(uv, 330.0, 31.0));
  let fade = smoothstep(0.35, 0.7, fbm(uv, 3.0, 41.0, 4));
  let veins = vein(uv, 3.0, 51.0, 0.012) * fade + 0.5 * vein(uv, 5.0, 61.0, 0.007) * (1.0 - fade);
  var albedo = mix(vec3f(0.70, 0.665, 0.61), vec3f(0.88, 0.86, 0.825), smoothstep(0.25, 0.75, cloud));
  albedo *= 0.965 + 0.07 * grain;
  albedo = mix(albedo, vec3f(0.50, 0.45, 0.39), 0.5 * veins);
  albedo = mix(albedo, vec3f(0.52, 0.47, 0.41), 0.16 * speck);
  textureStore(image, id.xy, vec4f(albedo, clamp(0.5 + (grain - 0.5) * 0.8 + 0.25 * veins, 0.0, 1.0)));
}
`;

const HALVE = /* wgsl */ `
@group(0) @binding(0) var image: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(1) var source: texture_2d<f32>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = 2u * id.xy;
  let sum = textureLoad(source, p, 0) + textureLoad(source, p + vec2u(1, 0), 0) + textureLoad(source, p + vec2u(0, 1), 0) + textureLoad(source, p + 1u, 0);
  textureStore(image, id.xy, 0.25 * sum);
}
`;

/** What the jellies stand on and what they mirror. Drawn once, at the start. */
export interface Room {
  readonly cube: GPUTextureView;
  readonly stone: GPUTextureView;
}

export function createRoom(device: GPUDevice): Room {
  const usage = GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING;
  const cube = device.createTexture({ size: [ROOM_SIZE, ROOM_SIZE, 6], mipLevelCount: ROOM_LEVELS, format: "rgba16float", usage });
  const stone = device.createTexture({ size: [STONE_SIZE, STONE_SIZE], mipLevelCount: levelsOf(STONE_SIZE), format: "rgba8unorm", usage });
  const pipeline = (code: string) => device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code }) } });
  const rooms = pipeline(ROOM), stones = pipeline(STONE), halve = pipeline(HALVE);

  const encoder = device.createCommandEncoder();
  const pass = encoder.beginComputePass();
  const run = (pipeline: GPUComputePipeline, resources: GPUBindingResource[], size: number, layers = 1) => {
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: resources.map((resource, binding) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), layers);
  };
  for (let level = 0; level < ROOM_LEVELS; level++) {
    const blur = device.createBuffer({ size: 8, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Level 0 is only smoothed within a texel.
    device.queue.writeBuffer(blur, 0, Float32Array.of((1.5 * 2 ** level) / ROOM_SIZE, level === 0 ? 4 : 64));
    run(rooms, [cube.createView({ dimension: "2d-array", baseMipLevel: level, mipLevelCount: 1 }), { buffer: blur }], ROOM_SIZE >> level, 6);
  }
  const levelOf = (level: number) => stone.createView({ baseMipLevel: level, mipLevelCount: 1 });
  run(stones, [levelOf(0)], STONE_SIZE);
  for (let level = 1; level < stone.mipLevelCount; level++) run(halve, [levelOf(level), levelOf(level - 1)], STONE_SIZE >> level);
  pass.end();
  device.queue.submit([encoder.finish()]);
  return { cube: cube.createView({ dimension: "cube" }), stone: stone.createView() };
}
