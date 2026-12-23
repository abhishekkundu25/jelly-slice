// Photons that crossed jelly plus the soft-edged direct light around it.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uDepth;
uniform sampler2D uFar;
uniform sampler2D uPhotons;
uniform sampler2D uSoftPhotons;
uniform sampler2D uPenumbra;
uniform vec3 uRegion;

const float TOOL_DEPTH = 10.0;
const int SEARCH = 12;
const int COUNT = 36;

// Between four texels a read averages them, so these four add up to a tent of three by three.
vec3 blurPhotons(vec2 uv) {
  vec2 t = 0.5 / vec2(textureSize(uPhotons, 0));
  return 0.25 * (
    texture(uPhotons, uv - t).rgb + texture(uPhotons, uv + t).rgb +
    texture(uPhotons, uv + vec2(t.x, -t.y)).rgb + texture(uPhotons, uv + vec2(-t.x, t.y)).rgb);
}

float blockedLight() {
  ivec2 block = ivec2(gl_FragCoord.xy) * COVER_SIZE / textureSize(uDepth, 0);
  vec2 penumbra = texelFetch(uPenumbra, block, 0).rg;
  if (penumbra.r == 0.0) return 0.0;
  if (penumbra.g == 1.0) return 1.0;
  float scale = 1.0 / (2.0 * uRegion.z);
  float height = 0.0, weight = 0.0;
  for (int i = 0; i < SEARCH; i++) {
    float r = sqrt((float(i) + 0.5) / float(SEARCH)) * SHADOW_SEARCH * scale;
    float a = float(i) * 2.399963;
    vec2 q = vUv + vec2(cos(a), sin(a)) * r;
    float covered = step(0.5, texture(uDepth, q).w);
    height += covered * max(texture(uFar, q).w, 0.0);
    weight += covered;
  }
  height = weight > 0.0 ? height / weight : 0.0;
  float radius = shadowRadius(height) * scale;
  float blocked = 0.0;
  // A different turn for every texel hides the steps of a wide blur.
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  for (int i = 0; i < COUNT; i++) {
    float r = sqrt((float(i) + 0.5) / float(COUNT)) * radius;
    float a = float(i) * 2.399963 + turn;
    vec4 depth = texture(uDepth, vUv + vec2(cos(a), sin(a)) * r);
    // Light that the room bounces under a tool keeps its shadow from going black.
    blocked += min(depth.w, 1.0) * (depth.r > TOOL_DEPTH ? 0.7 : 1.0);
  }
  return blocked / float(COUNT);
}

void main() {
  outColor = vec4(1.0 - blockedLight() + blurPhotons(vUv) + texture(uSoftPhotons, vUv).rgb, 1.0);
}
