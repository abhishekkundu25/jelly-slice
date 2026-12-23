import { PLAIN } from "../render/flavours.ts";
import { TO_KEY } from "./room.ts";

/** Words of a vertex: place in its cell, normal, and the nodes of the cell. */
export const VERTEX_WORDS = 12;
/** Triangles per level of detail, from close up to far away, and the height in pixels from which each is used. */
export const LEVEL_TRIANGLES = [Infinity, 7000, 1800, 500, 150];
const LEVEL_PIXELS = [330, 150, 70, 32];
export const LEVELS = LEVEL_TRIANGLES.length;
/** Words of the arguments of an indexed draw. */
export const DRAW_WORDS = 5;
const POSE_THREADS = 64;

const vec3 = (c: readonly number[]) => `vec3f(${c.map((x) => x.toFixed(5)).join(", ")})`;

const VIEW = /* wgsl */ `
struct View {
  viewProjection: mat4x4f,
  eye: vec3f,
  /** Size of a pixel one unit away. */
  pixel: f32,
  forward: vec3f,
  right: vec3f,
  up: vec3f,
}
`;

/**
 * Puts the nodes of the jellies of one mould into the world, and lists those that the camera sees by level of detail.
 */
export function poseShader(mould: { nodeCount: number; capacity: number; scale: number; middle: number }): string {
  return /* wgsl */ `
${VIEW}
struct Jelly { offset: vec3f, topSpeed: f32, calmTime: f32, quietTime: f32, asleep: u32, pad: u32 }

@group(0) @binding(0) var<uniform> view: View;
/** Place on the table, turn, and flavour. */
@group(0) @binding(1) var<storage, read> homes: array<vec4f>;
@group(0) @binding(2) var<storage, read> jellies: array<Jelly>;
@group(0) @binding(3) var<storage, read> rest: array<vec4f>;
@group(0) @binding(4) var<storage, read> places: array<vec4f>;
@group(0) @binding(5) var<storage, read> shifts: array<array<f32, 3>>;
@group(0) @binding(6) var<storage, read_write> nodes: array<vec4f>;
/** For each level the jellies to draw with it. */
@group(0) @binding(7) var<storage, read_write> lists: array<u32>;
/** Draws of the jellies, of their light and of the shade under them, one for each level. */
@group(0) @binding(8) var<storage, read_write> draws: array<atomic<u32>>;

const NODES = ${mould.nodeCount}u;

fn nodeAt(jelly: u32, n: u32, home: vec4f, turn: vec2f) -> vec3f {
  let at = jelly * NODES + n;
  let p = (jellies[jelly].offset + rest[n].xyz + places[at].xyz + vec3f(shifts[at][0], shifts[at][1], shifts[at][2])) * ${(1 / mould.scale).toFixed(8)};
  return vec3f(home.x + turn.x * p.x + turn.y * p.z, p.y, home.y - turn.y * p.x + turn.x * p.z);
}

/** Whether a ball around the jelly and the light that it throws is in the picture. */
fn isSeen(p: vec3f) -> bool {
  let radius = 2.6;
  let way = p - view.eye;
  let depth = dot(way, view.forward);
  if (depth < -radius) { return false; }
  let wide = length(view.right); let tall = length(view.up);
  let x = abs(dot(way, view.right)) / wide; let y = abs(dot(way, view.up)) / tall;
  return x - depth * wide < radius * sqrt(1.0 + wide * wide) && y - depth * tall < radius * sqrt(1.0 + tall * tall);
}

@compute @workgroup_size(${POSE_THREADS})
fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) thread: u32) {
  let jelly = group.x;
  let home = homes[jelly];
  let turn = vec2f(cos(home.z), sin(home.z));
  let middle = nodeAt(jelly, ${mould.middle}u, home, turn);
  if (!isSeen(middle)) { return; }
  for (var n = thread; n < NODES; n += ${POSE_THREADS}u) { nodes[jelly * NODES + n] = vec4f(nodeAt(jelly, n, home, turn), 0.0); }
  if (thread != 0u) { return; }
  let pixels = 1.4 / (max(distance(middle, view.eye), 0.5) * view.pixel);
  var level = 0u;
${LEVEL_PIXELS.map((pixels) => `  level += u32(pixels < ${pixels}.0);`).join("\n")}
  let at = atomicAdd(&draws[level * ${DRAW_WORDS}u + 1u], 1u);
  atomicAdd(&draws[(level + ${LEVELS}u) * ${DRAW_WORDS}u + 1u], 1u);
  atomicAdd(&draws[(level + ${2 * LEVELS}u) * ${DRAW_WORDS}u + 1u], 1u);
  lists[level * ${mould.capacity}u + at] = jelly;
}
`;
}

/** Group 0 is the same for all moulds, group 1 belongs to a mould and level of detail. */
const JELLY_VERTEX = /* wgsl */ `
struct Vertex { uvw: vec3f, normal: u32, nodes: vec4u, rest: vec4f }

@group(1) @binding(0) var<storage, read> vertices: array<Vertex>;
@group(1) @binding(1) var<storage, read> nodes: array<vec4f>;
@group(1) @binding(2) var<storage, read> list: array<u32>;
@group(1) @binding(3) var<storage, read> homes: array<vec4f>;
@group(1) @binding(4) var<uniform> nodeCount: vec4u;

struct Skin { position: vec3f, normal: vec3f, flavour: u32 }

fn skin(index: u32, instance: u32) -> Skin {
  let vertex = vertices[index];
  let jelly = list[instance];
  let base = jelly * nodeCount.x;
  let low = base + (vertex.nodes & vec4u(0xffffu)); let high = base + (vertex.nodes >> vec4u(16u));
  let p0 = nodes[low.x].xyz; let p2 = nodes[low.y].xyz; let p4 = nodes[low.z].xyz; let p6 = nodes[low.w].xyz;
  let d0 = nodes[high.x].xyz - p0; let d2 = nodes[high.y].xyz - p2; let d4 = nodes[high.z].xyz - p4; let d6 = nodes[high.w].xyz - p6;
  let u = vertex.uvw.x; let v = vertex.uvw.y; let w = vertex.uvw.z;
  // Along x, then y, then z.
  let q0 = p0 + u * d0; let q1 = p2 + u * d2; let q2 = p4 + u * d4; let q3 = p6 + u * d6;
  let r0 = mix(q0, q1, v); let r1 = mix(q2, q3, v);
  let alongU = mix(mix(d0, d2, v), mix(d4, d6, v), w);
  let alongV = mix(q1 - q0, q3 - q2, w);
  let alongW = r1 - r0;
  // Normals turn with the cofactors of the deformation.
  let n = unpack4x8snorm(vertex.normal).xyz;
  let normal = n.x * cross(alongV, alongW) + n.y * cross(alongW, alongU) + n.z * cross(alongU, alongV);
  return Skin(mix(r0, r1, w), normalize(normal), u32(homes[jelly].w));
}
`;

const LIGHT = /* wgsl */ `
const TO_KEY = ${vec3(TO_KEY)};
const KEY = 0.80 * vec3f(1.0, 0.965, 0.905);
const FILL = 0.25 * vec3f(0.96, 1.0, 1.06);
const SKY = vec3f(0.36, 0.37, 0.38);
const IOR = 1.36;
const PI = 3.14159265;
/** Absorption and scattering per unit of path. In w of the first the blur, and of the second how much light goes on ahead. */
const ABSORB = array(${PLAIN.map(({ absorb, haze }) => `vec4f(${[...absorb, haze].join(", ")})`).join(", ")});
const SCATTER = array(${PLAIN.map(({ scatter, anisotropy }) => `vec4f(${[...scatter, anisotropy].join(", ")})`).join(", ")});
`;

/** Normal and depth of the back faces of what is nearest. Jelly needs them to know where a ray leaves it. */
export const BACK_SHADER = /* wgsl */ `
${VIEW}
@group(0) @binding(0) var<uniform> view: View;
${JELLY_VERTEX}
struct Inner { @builtin(position) clip: vec4f, @location(0) normal: vec3f, @location(1) depth: f32 }

@vertex
fn backVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> Inner {
  let s = skin(index, instance);
  return Inner(view.viewProjection * vec4f(s.position, 1.0), s.normal, dot(s.position - view.eye, view.forward));
}

@fragment
fn backFragment(in: Inner) -> @location(0) vec4f { return vec4f(normalize(in.normal), in.depth); }
`;

/**
 * Light on the table, seen from the camera as if nothing stood on it. Colour that has gone through jelly adds up,
 * alpha is the share of the lamp that jelly keeps away. The second target is how much of the room it hides.
 */
export const LIGHT_SHADER = /* wgsl */ `
${VIEW}
${LIGHT}
@group(0) @binding(0) var<uniform> view: View;
${JELLY_VERTEX}
struct Beam {
  @builtin(position) clip: vec4f,
  /** Where the light would land without jelly, and where it does. */
  @location(0) before: vec2f,
  @location(1) after: vec2f,
  @location(2) facing: f32,
  @location(3) path: f32,
  @location(4) @interpolate(flat) flavour: u32,
}
struct Lit { @location(0) light: vec4f, @location(1) open: vec4f }

fn beamOf(s: Skin, through: bool) -> Beam {
  let facing = dot(s.normal, TO_KEY);
  let height = max(s.position.y, 0.0);
  let bent = refract(-TO_KEY, normalize(s.normal + max(0.0, 0.05 - facing) * TO_KEY), 1.0 / IOR);
  let before = s.position.xz - TO_KEY.xz * (height / TO_KEY.y);
  let after = s.position.xz + bent.xz * (height / max(-bent.y, 0.3));
  let landed = select(before, after, through);
  return Beam(view.viewProjection * vec4f(landed.x, 0.0, landed.y, 1.0), before, after, facing, height / max(-bent.y, 0.3), s.flavour);
}

@vertex
fn shadowVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> Beam { return beamOf(skin(index, instance), false); }

@fragment
fn shadowFragment(in: Beam) -> Lit {
  if (in.facing <= 0.0) { discard; }
  return Lit(vec4f(0.0, 0.0, 0.0, 1.0), vec4f(1.0));
}

@vertex
fn beamVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> Beam { return beamOf(skin(index, instance), true); }

/** Light gets brighter where the jelly gathers it on a smaller area. */
@fragment
fn beamFragment(in: Beam) -> Lit {
  let bx = dpdx(in.before); let by = dpdy(in.before); let ax = dpdx(in.after); let ay = dpdy(in.after);
  if (in.facing <= 0.0) { discard; }
  let gathered = min(abs(bx.x * by.y - bx.y * by.x) / max(abs(ax.x * ay.y - ax.y * ay.x), 1e-9), 5.0);
  let extinction = ABSORB[in.flavour].rgb + 0.6 * SCATTER[in.flavour].rgb;
  let entering = 1.0 - pow(1.0 - in.facing, 5.0);
  return Lit(vec4f(0.92 * entering * gathered * exp(-extinction * min(in.path, 1.7)), 0.0), vec4f(1.0));
}

struct Shade { @builtin(position) clip: vec4f, @location(0) at: vec2f, @location(1) height: f32 }

/** A soft disc under each jelly. */
@vertex
fn shadeVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> Shade {
  let corner = vec2f(f32(index & 1u), f32(index >> 1u)) * 2.0 - 1.0;
  let middle = nodes[list[instance] * nodeCount.x + nodeCount.y].xyz;
  let at = middle.xz + 2.1 * corner;
  return Shade(view.viewProjection * vec4f(at.x, 0.0, at.y, 1.0), 2.1 * corner, max(0.0, middle.y - 0.6));
}

@fragment
fn shadeFragment(in: Shade) -> Lit {
  let hidden = 0.62 * exp(-1.5 * in.height) * (1.0 - smoothstep(0.55, 2.05, length(in.at)));
  return Lit(vec4f(0.0), vec4f(1.0 - hidden));
}
`;

/** Softens the light on the table by the same width everywhere, as the window is not a point. */
export const SOFTEN_SHADER = /* wgsl */ `
${VIEW}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var lights: texture_2d<f32>;
@group(0) @binding(2) var smooth_: sampler;

const TAPS = 16;

@vertex
fn softenVertex(@builtin(vertex_index) index: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn softenFragment(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(lights));
  let p = at.xy / size * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0);
  let dir = view.forward + p.x * view.right + p.y * view.up;
  if (dir.y > -0.001) { return vec4f(0.0); }
  // A circle on the table is a flat ellipse in the picture.
  let far = -view.eye.y / dir.y;
  let radius = max(0.045 / (far * 2.0 * view.pixel), 0.9) * vec2f(1.0, max(-normalize(dir).y, 0.35));
  var sum = vec4f(0.0);
  for (var i = 0; i < TAPS; i++) {
    let angle = f32(i) * 2.399963;
    sum += textureSampleLevel(lights, smooth_, (at.xy + radius * sqrt((f32(i) + 0.5) / f32(TAPS)) * vec2f(cos(angle), sin(angle))) / size, 0.0);
  }
  return sum / f32(TAPS);
}
`;

/** The picture: the jellies, and the table behind them. */
export const PICTURE_SHADER = /* wgsl */ `
${VIEW}
${LIGHT}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var backs: texture_2d<f32>;
@group(0) @binding(2) var lights: texture_2d<f32>;
@group(0) @binding(3) var openness: texture_2d<f32>;
@group(0) @binding(4) var stone: texture_2d<f32>;
@group(0) @binding(5) var room: texture_cube<f32>;
@group(0) @binding(6) var smooth_: sampler;
@group(0) @binding(7) var tiled: sampler;
${JELLY_VERTEX}

fn luminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

/** The curve of src/render/shaders/grade.frag.glsl. */
fn film(x: f32) -> f32 {
  let toe = x * x / (x + 0.06);
  return select(0.56 + 0.44 * (1.0 - exp(-(toe - 0.56) / 0.44)), toe, toe < 0.56);
}

fn develop(color: vec3f, pixel: vec2f) -> vec4f {
  let q = (pixel * 0.5 / vec2f(textureDimensions(backs)) - 0.5) * vec2f(1.4, 1.0);
  let c = max(color * (1.13 - 0.36 * smoothstep(0.1, 0.95, dot(q, q))), vec3f(1e-5));
  let peak = max(c.r, max(c.g, c.b));
  let mapped = mix(c * (film(peak) / peak), vec3f(film(c.r), film(c.g), film(c.b)), 0.45);
  let white = 1.0 - 1.0 / (1.0 + 0.10 * max(peak - 1.0, 0.0));
  let linear = clamp(mix(mapped, vec3f(film(peak)), white), vec3f(0.0), vec3f(1.0));
  return vec4f(select(1.055 * pow(linear, vec3f(1.0 / 2.4)) - 0.055, linear * 12.92, linear < vec3f(0.0031308)), 1.0);
}

fn screenOf(p: vec3f) -> vec2f {
  let clip = view.viewProjection * vec4f(p, 1.0);
  return clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
}

/** The far end of the table goes over into the wall behind it. */
fn distant(dir: vec3f) -> vec3f {
  return vec3f(0.86, 0.77, 0.68) * textureSampleLevel(room, smooth_, vec3f(dir.x, max(dir.y, 0.0) + 0.05, dir.z), 4.6).rgb;
}
fn withAir(color: vec3f, p: vec3f) -> vec3f {
  let way = p - view.eye;
  let far = length(way);
  return mix(distant(way / far), color, exp(-pow(far / 105.0, 2.0)));
}

/** The table without its gloss. \`blur\` counts levels of the texture beyond what the distance asks for. */
fn tableAt(xz: vec2f, blur: f32) -> vec3f {
  let far = distance(vec3f(xz.x, 0.0, xz.y), view.eye);
  let level = log2(max(far * view.pixel * ${(1024 / 6.5).toFixed(1)}, 1.0)) + 0.5 + blur;
  let fine = textureSampleLevel(stone, tiled, xz / 6.5, level).rgb;
  let broad = textureSampleLevel(stone, tiled, xz.yx / 17.5 + 0.37, level + 1.0).rgb;
  let uv = screenOf(vec3f(xz.x, 0.0, xz.y));
  let light = textureSampleLevel(lights, smooth_, uv, 0.0);
  let open = textureSampleLevel(openness, smooth_, uv, 0.0).r;
  return fine * (0.60 + 0.2 * broad) * (KEY * (1.0 - min(light.a, 1.0) + light.rgb) + FILL * open);
}

/** What a ray sees that leaves a jelly or bounces off it. */
fn surroundings(origin: vec3f, dir: vec3f, blur: f32) -> vec3f {
  if (dir.y > -0.02) { return textureSampleLevel(room, smooth_, dir, blur).rgb; }
  let hit = origin.xz - dir.xz * (origin.y / dir.y);
  return tableAt(hit, blur);
}

fn fresnel(cosine: f32, eta: f32) -> f32 {
  let square = eta * eta - 1.0 + cosine * cosine;
  if (square <= 0.0) { return 1.0; }
  let g = sqrt(square);
  let a = (g - cosine) / (g + cosine);
  let b = (cosine * (g + cosine) - 1.0) / (cosine * (g - cosine) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

struct Outer { @builtin(position) clip: vec4f, @location(0) world: vec3f, @location(1) normal: vec3f, @location(2) @interpolate(flat) flavour: u32 }

@vertex
fn jellyVertex(@builtin(vertex_index) index: u32, @builtin(instance_index) instance: u32) -> Outer {
  let s = skin(index, instance);
  return Outer(view.viewProjection * vec4f(s.position, 1.0), s.position, s.normal, s.flavour);
}

/**
 * Normal and depth of the back face in a direction. Smooth, but not across an outline, where the mean of two
 * unrelated faces would be neither.
 */
fn backAt(uv: vec2f) -> vec4f {
  let size = vec2f(textureDimensions(backs));
  let nearest = textureLoad(backs, vec2i(clamp(uv, vec2f(0.0), vec2f(0.9999)) * size), 0);
  let mean = textureSampleLevel(backs, smooth_, uv, 0.0);
  return select(nearest, mean, abs(mean.w - nearest.w) < 0.04);
}

/** Follows the ray through the jelly, as src/render/shaders/jelly.frag.glsl does with more care. */
@fragment
fn jellyFragment(in: Outer) -> @location(0) vec4f {
  let ray = in.world - view.eye;
  let far = length(ray);
  let dir = ray / far;
  var normal = normalize(in.normal);
  normal = normalize(normal - max(dot(normal, dir) + 0.06, 0.0) * dir);
  let reflectance = fresnel(-dot(normal, dir), IOR);

  let turn = 2.0 * max(length(dpdx(in.normal)), length(dpdy(in.normal)));
  let gloss = max(0.3, log2(max(turn, 1e-5) * 165.0));
  var reflection = surroundings(in.world, reflect(dir, normal), gloss);
  // A pale room would lay a veil over the colour, so only bright things and grazing views mirror at full strength.
  reflection *= mix(0.42, 1.0, max(smoothstep(1.2, 4.0, luminance(reflection)), smoothstep(0.1, 0.5, reflectance)));

  let absorb = ABSORB[in.flavour]; let scatter = SCATTER[in.flavour];
  let extinction = absorb.rgb + 0.6 * scatter.rgb;
  let inward = refract(dir, normal, 1.0 / IOR);

  // The way through, corrected a few times by how far the ray is from the back face where it arrives.
  let ahead = max(dot(inward, view.forward), 0.3);
  let start = dot(ray, view.forward);
  var back = backAt(in.clip.xy * 0.5 / vec2f(textureDimensions(backs)));
  // Right at the outline the back face may belong to what is behind. The jelly is thin there.
  if (back.w < start - 0.05 || back.w > start + 2.6) { back = vec4f(inward, start + 0.03); }
  var way = clamp((back.w - start) / ahead, 0.02, 2.4);
  for (var i = 0; i < 3; i++) {
    let next = backAt(screenOf(in.world + inward * way));
    let miss = next.w - (start + ahead * way);
    // Beyond the outline there is another jelly or none.
    if (abs(miss) > 1.1) { way *= 0.8; continue; }
    way = clamp(way + miss / ahead, 0.02, 2.6);
    back = next;
  }
  let down = select(1e3, -in.world.y / inward.y, inward.y < -0.01);
  let onTable = down < way + 0.04;
  way = min(way, max(down, 0.0));
  let leaves = in.world + inward * way;
  // Thin jelly still reads as coloured, so the first bit of path counts for more. In a crease the ray soon enters
  // the next lobe, which this does not follow, and milky jelly would show a crack there.
  let milky = way + 0.45;
  let through = exp(-absorb.rgb * (way + 0.45 * (1.0 - exp(-22.0 * way))) - 0.6 * scatter.rgb * milky);
  let blur = absorb.w * (0.6 + 1.6 * way);

  var beyond: vec3f;
  if (onTable) {
    beyond = 0.97 * tableAt(leaves.xz, blur);
  } else {
    var exit = normalize(back.xyz + 1e-4);
    exit = normalize(exit + max(0.02 - dot(exit, inward), 0.0) * inward);
    let inside = fresnel(max(dot(exit, inward), 0.0), 1.0 / IOR);
    let out = refract(inward, -exit, IOR);
    let bounced = reflect(inward, -exit);
    let second = select(textureSampleLevel(room, smooth_, bounced, 3.0 + blur).rgb, tableAt(leaves.xz - bounced.xz * (leaves.y / min(bounced.y, -0.2)), blur + 1.0), bounced.y < 0.0);
    beyond = inside * min(second, vec3f(2.5)) * exp(-extinction * 0.8);
    if (inside < 0.99) { beyond += (1.0 - inside) * min(surroundings(leaves, out, blur + 1.0), vec3f(1.6)); }
  }

  // Light scattered towards the eye, from about where most of it comes from.
  let total = absorb.rgb + scatter.rgb;
  let softened = absorb.rgb + 0.16 * scatter.rgb;
  let g = scatter.w;
  let spread = 1.0 + g * g - 2.0 * g * dot(inward, TO_KEY);
  let phase = mix((1.0 - g * g) / (4.0 * PI * spread * sqrt(spread)), 1.0 / (4.0 * PI), 0.35);
  let depth = min(0.5 * way, 0.7 / (total.r + total.g + total.b) * 3.0);
  let facing = dot(normal, TO_KEY);
  let toLight = depth / max(0.35 + 0.65 * facing, 0.12) + 0.5 * max(-facing, 0.0);
  let albedo = scatter.rgb / total;
  let source = KEY * 5.1 * phase * exp(-softened * toLight) + SKY * exp(-1.2 * softened * depth) * (0.75 + 0.25 * normal.y)
    + 0.27 * KEY * exp(-1.3 * extinction * max(in.world.y, 0.0));
  let scattered = albedo * (1.0 + 0.5 * albedo * albedo) * source * (1.0 - exp(-total * mix(way, milky, smoothstep(1.0, 4.0, scatter.g))));

  return develop(withAir((beyond * through + scattered) * (1.0 - reflectance) + reflection * reflectance, in.world), in.clip.xy);
}

struct Behind { @builtin(position) clip: vec4f, @location(0) ray: vec3f }

@vertex
fn tableVertex(@builtin(vertex_index) index: u32) -> Behind {
  let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u)) * 2.0 - 1.0;
  return Behind(vec4f(p, 1.0, 1.0), view.forward + p.x * view.right + p.y * view.up);
}

@fragment
fn tableFragment(in: Behind) -> @location(0) vec4f {
  let dir = normalize(in.ray);
  if (dir.y > -0.001) { return develop(distant(dir), in.clip.xy); }
  let p = view.eye - dir * (view.eye.y / dir.y);
  let open = textureSampleLevel(openness, smooth_, in.clip.xy * 0.5 / vec2f(textureDimensions(openness)), 0.0).r;
  let schlick = pow(1.0 + dir.y, 5.0);
  let sheen = textureSampleLevel(room, smooth_, reflect(dir, vec3f(0, 1, 0)), 4.0).rgb * open * (0.028 + 0.45 * schlick);
  return develop(withAir(tableAt(p.xz, 0.0) + sheen, p), in.clip.xy);
}
`;
