uniform sampler2D uStone;
uniform sampler2D uKeyMap;
uniform sampler2D uAmbientMap;
uniform sampler2D uWetMap;
uniform samplerCube uEnvironment;
uniform samplerCube uSoftEnvironment;
uniform vec3 uRegion;
// Small lights: the hot disc of the black hole and the time stone.
uniform vec3 uGlowAt[GLOWS];
uniform vec3 uGlow[GLOWS];
uniform bool uGlowing; // whether any of them shines
uniform vec4 uPull; // where the time stone draws light to on the table, its phase and its strength

const vec3 KEY = 0.80 * vec3(1.0, 0.965, 0.905);
const vec3 FILL = 0.25 * vec3(0.96, 1.0, 1.06);
const float TABLE_RADIUS = 9.0;
const float STONE_SIZE = 6.5;
const float WET_HALF = 7.5;
const float FILM_COLOUR = 0.22; // the colour of the film for each unit of absorption, as in contact.frag

vec2 regionUv(vec2 xz) { return (xz - uRegion.xy) / (2.0 * uRegion.z) + 0.5; }

// The light maps end at the region. Beyond it a crumb on the border would be smeared into a long line,
// so the light fades to open sky just before.
vec3 openOutside(vec3 light, vec2 uv) {
  vec2 edge = smoothstep(0.5, 0.47, abs(uv - 0.5));
  return mix(vec3(1.0), light, edge.x * edge.y);
}

vec3 keyAt(vec2 xz, float lod) {
  vec2 uv = regionUv(xz);
  return openOutside(textureLod(uKeyMap, uv, lod).rgb, uv);
}

vec3 ambientAt(vec2 xz) {
  vec2 uv = regionUv(xz);
  return openOutside(texture(uAmbientMap, uv).rgb, uv);
}

vec3 stoneAlbedo(vec2 xz, float bias) {
  vec3 fine = texture(uStone, xz / STONE_SIZE, bias).rgb;
  vec3 broad = texture(uStone, xz.yx / (STONE_SIZE * 2.7) + 0.37, bias + 3.0).rgb;
  return fine * (0.60 + 0.2 * broad);
}

// xyz: absorbance left by the juice, w: how moist the stone is, and above 1 how deep it is under a puddle.
// Four taps give a cubic B-spline, which hides the texels of the film map.
vec4 filmAt(vec2 xz) {
  vec2 size = vec2(textureSize(uWetMap, 0));
  vec2 p = (xz / (2.0 * WET_HALF) + 0.5) * size - 0.5;
  vec2 f = fract(p);
  p -= f;
  if (textureLod(uWetMap, (p + f + 0.5) / size, 0.0).w == 0.0) return vec4(0.0);
  vec2 g = 1.0 - f;
  vec2 w0 = g * g * g / 6.0;
  vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  vec2 w3 = f * f * f / 6.0;
  vec2 low = w0 + w1;
  vec2 high = 1.0 - low;
  vec2 a = (p - 0.5 + w1 / low) / size;
  vec2 b = (p + 1.5 + w3 / high) / size;
  vec4 film =
    low.y * (low.x * textureLod(uWetMap, a, 0.0) + high.x * textureLod(uWetMap, vec2(b.x, a.y), 0.0)) +
    high.y * (low.x * textureLod(uWetMap, vec2(a.x, b.y), 0.0) + high.x * textureLod(uWetMap, b, 0.0));
  float ragged = textureLod(uStone, xz / 2.3, 3.0).a + 0.5 * textureLod(uStone, xz.yx / 0.9, 3.0).a - 0.75;
  film.w = min(film.w, 1.0);
  film.w = smoothstep(0.1, 1.0, film.w + ragged * 0.5 * film.w * (1.0 - film.w) * 4.0);
  return film;
}

vec3 glowOn(vec3 p, vec3 n) {
  vec3 sum = vec3(0.0);
  if (!uGlowing) return sum;
  for (int i = 0; i < GLOWS; i++) {
    vec3 to = uGlowAt[i] - p;
    float far = dot(to, to) + 0.05;
    sum += uGlow[i] * max(dot(to, n), 0.0) / (far * sqrt(far));
  }
  return sum;
}

// Thin rings of light that close in on the jelly while the time stone works.
vec3 pull(vec2 xz) {
  if (uPull.w <= 0.0) return vec3(0.0);
  float d = distance(xz, uPull.xy);
  float wave = fract(d / 1.3 + uPull.z);
  float front = exp(-wave * 26.0) + 0.22 * exp(-wave * 5.0);
  return vec3(0.05, 1.0, 0.4) * front * uPull.w * 0.55 * smoothstep(5.5, 1.6, d);
}

vec3 litStone(vec2 xz, vec4 film, float bias, float keyLod) {
  vec3 albedo = stoneAlbedo(xz, bias);
  albedo = albedo * mix(vec3(1.0), 0.95 * exp(-0.07 * film.rgb), min(film.w, 1.0));
  vec3 light = KEY * keyAt(xz, keyLod) + FILL * ambientAt(xz) + glowOn(vec3(xz.x, 0.0, xz.y), vec3(0.0, 1.0, 0.0)) + pull(xz);
  if (film.w > 1.0) {
    vec3 dye = film.rgb / FILM_COLOUR, cloud = cloudOf(dye), all = dye + cloud, left = exp(-all * (film.w - 1.0));
    return (albedo * left + cloud / all * (1.0 - left)) * light;
  }
  return albedo * light;
}

// The table as seen through jelly, where the grain of the film does not show.
vec3 tableDiffuse(vec2 xz, float bias, float keyLod) {
  return litStone(xz, textureLod(uWetMap, xz / (2.0 * WET_HALF) + 0.5, 0.0), bias, keyLod);
}

// What a ray that leaves the jelly or bounces off it sees when nothing else is in the way.
vec3 surroundings(vec3 origin, vec3 dir, float lod) {
#ifndef AIRBORNE
  if (dir.y < -0.0005) {
    vec2 hit = origin.xz - dir.xz * (origin.y / dir.y);
    float inside = 1.0 - smoothstep(TABLE_RADIUS - 0.2, TABLE_RADIUS, length(hit));
    vec3 beyond = textureLod(uEnvironment, dir, max(lod, 4.0)).rgb;
    if (inside > 0.0) return mix(beyond, tableDiffuse(hit, lod, lod * 0.6), inside);
    return beyond;
  }
#endif
  return textureLod(uEnvironment, dir, lod).rgb;
}
