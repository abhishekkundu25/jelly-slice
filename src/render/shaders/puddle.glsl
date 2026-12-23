// The puddles as seen by the eye: a height field over the table, with stone below it.
uniform sampler2D uPool;
uniform sampler2D uPoolDye;
uniform sampler2D uPoolLight;
uniform vec4 uPoolFrame;
uniform vec4 uPoolArea;
uniform float uPoolTop;
uniform sampler2D uPoolTops;
uniform sampler2D uMirror;
uniform mat4 uViewProjection;

vec2 poolUv(vec2 xz) { return (xz - uPoolFrame.xy) * uPoolFrame.zw; }
float heightAt(vec2 xz) { return heightOf(textureLod(uPool, poolUv(xz), 0.0).x); }

// Whether the maps say something about a place.
bool nearPuddle(vec2 xz) {
  vec2 uv = poolUv(xz);
  return uPoolTop > 0.0 && uv == clamp(uv, 0.0, 1.0) && textureLod(uPoolTops, uv, 0.0).x > 0.0;
}

vec3 dyeOf(vec2 xz) { return textureLod(uPoolDye, poolUv(xz), 0.0).rgb; }

// How far along a ray the surface of a puddle is, or -1.
float meetPuddle(vec3 eye, vec3 dir) {
  if (dir.y > -1e-3) return -1.0;
  float leave = -eye.y / dir.y, enter = leave + uPoolTop / dir.y;
  vec2 a = eye.xz + dir.xz * enter, b = eye.xz + dir.xz * leave;
  if (any(lessThan(max(a, b), uPoolArea.xy)) || any(greaterThan(min(a, b), uPoolArea.zw))) return -1.0;
  float top = max(textureLod(uPoolTops, poolUv(mix(a, b, 0.25)), 0.0).x, textureLod(uPoolTops, poolUv(mix(a, b, 0.75)), 0.0).x);
  if (top == 0.0) return -1.0;
  enter = leave + top / dir.y;
  // Most liquid is shallow, so the steps get smaller towards the table.
  const int STEPS = 12;
  float above = top, last = enter;
  for (int i = 1; i <= STEPS; i++) {
    float u = 1.0 - float(i) / float(STEPS), t = mix(leave, enter, u * u);
    float over = top * u * u - heightAt(eye.xz + dir.xz * t);
    if (over >= 0.0 && i < STEPS || over > -1e-4) {
      above = over;
      last = t;
      continue;
    }
    float low = last, high = t, below = over;
    for (int k = 0; k < 4; k++) {
      float middle = mix(low, high, clamp(above / (above - below), 0.1, 0.9));
      float gap = eye.y + dir.y * middle - heightAt(eye.xz + dir.xz * middle);
      if (gap > 0.0) low = middle, above = gap; else high = middle, below = gap;
    }
    // The last step can start a hair below the surface. Unclamped it could then end far under the table, where liquid
    // of a negative depth would let through endless light.
    return mix(low, high, clamp(above / max(above - below, 1e-6), 0.0, 1.0));
  }
  return -1.0;
}

vec3 levelAt(vec2 xz) { return normalOf(textureLod(uPool, poolUv(xz), 0.0)); }

vec2 onScreenAt(vec3 p) {
  vec4 clip = uViewProjection * vec4(p, 1.0);
  return clip.xy / clip.w * 0.5 + 0.5;
}

float schlickOf(float cosine) { return 0.034 + 0.966 * pow(1.0 - clamp(cosine, 0.0, 1.0), 5.0); }

vec3 roomLight(vec2 xz) { return 0.75 * KEY * keyAt(xz, 3.0) + FILL * ambientAt(xz); }

// What the surface of a liquid mirrors: the room, the jelly from the picture that the table mirrors, and past a steep
// rim the table itself.
vec3 mirroredIn(vec3 point, vec3 view, vec3 normal, float lod, float openness) {
  vec3 up = reflect(view, normal), seen = point + 0.5 * vec3(up.x, abs(up.y), up.z);
  vec4 jelly = textureLod(uMirror, onScreenAt(vec3(seen.x, -seen.y, seen.z)), 0.0);
  vec3 room = min(textureLod(uEnvironment, up, lod).rgb, vec3(20.0)) * openness * (1.0 - jelly.a) + min(jelly.rgb, vec3(1.2));
  return up.y > 0.02 ? room : mix(0.6 * roomLight(point.xz), room, smoothstep(-0.02, 0.02, up.y));
}

// Light that liquid of a colour scatters towards the eye on a way through it.
vec3 cloudy(vec3 dye, float way, vec3 light) {
  vec3 cloud = cloudOf(dye), all = dye + cloud;
  return cloud / all * (1.0 - exp(-all * steeped(way))) * light;
}

// The stone below a puddle, or beside it, with the light that the liquid leaves of the light.
vec3 stoneBy(vec2 xz, vec2 dx, vec2 dy, vec4 film, vec3 shaded, float keyLod) {
  vec3 fine = textureGrad(uStone, xz / STONE_SIZE, dx / STONE_SIZE, dy / STONE_SIZE).rgb;
  vec3 broad = textureLod(uStone, xz.yx / (STONE_SIZE * 2.7) + 0.37, 4.0).rgb;
  vec3 light = nearPuddle(xz) ? textureLod(uPoolLight, poolUv(xz), 0.0).rgb : vec3(1.0);
  // Right beside the rim a part of the room is hidden.
  float hidden = textureLod(uPool, poolUv(xz), 0.0).x / RIM, open = hidden < 1.0 ? 1.0 - 0.45 * hidden : 1.0;
  vec3 albedo = fine * (0.60 + 0.2 * broad) * mix(vec3(1.0), 0.95 * exp(-0.07 * film.rgb), min(film.w, 1.0));
  return albedo * (KEY * keyAt(xz, keyLod) * light + (FILL * ambientAt(xz) * open + glowOn(vec3(xz.x, 0.0, xz.y), vec3(0.0, 1.0, 0.0)) + pull(xz)) * shaded);
}

float opennessAt(vec2 xz) {
  return luminance(min(ambientAt(xz), vec3(1.0))) * mix(1.0, luminance(min(keyAt(xz, 2.0), vec3(1.0))), 0.35);
}

float shineOf(vec3 view, vec3 normal) { return schlickOf(max(-dot(view, normal), 0.1)); }

// The surface over what is seen through it. A pale room would lay a milky veil over the colour, so only bright things and
// grazing views mirror at full strength.
vec3 withShine(vec3 body, vec3 point, vec3 view, vec3 normal, float lod) {
  float shine = shineOf(view, normal);
  vec3 mirrored = mirroredIn(point, view, normal, lod, opennessAt(point.xz));
  mirrored *= mix(0.42, 1.0, max(smoothstep(1.2, 4.0, luminance(mirrored)), smoothstep(0.1, 0.5, shine)));
  return min(mix(body, mirrored, shine), vec3(40.0));
}

// How blurred the room is in a surface that turns this much from one pixel to the next.
float blurOf(float turn) { return log2(max(turn * 1300.0, 1.0)); }

float turnAt(vec3 point, vec3 normal, float pixel) { return distance(levelAt(point.xz + pixel), normal); }

// The very edge is thinner than a pixel, so it blends with what is beside it.
float coverOf(vec3 point, float pixel) { return smoothstep(0.0, max(0.006, pixel), min(point.y, heightAt(point.xz))); }

// A puddle with nothing but stone in and under it.
vec3 puddleSeen(vec3 point, vec3 view, vec2 dx, vec2 dy) {
  vec3 normal = levelAt(point.xz), inward = refract(view, normal, 1.0 / LIQUID_IOR);
  float way = point.y / max(-inward.y, 0.05);
  vec2 foot = point.xz + inward.xz * way;
  vec3 dye = dyeOf(point.xz);
  vec3 body = stoneBy(foot, dx, dy, vec4(0.0), passed(dye, point.y), 0.0) * passed(dye, way) + cloudy(dye, way, roomLight(foot));
  return withShine(body, point, view, normal, blurOf(turnAt(point, normal, 0.7 * length(dx))));
}
