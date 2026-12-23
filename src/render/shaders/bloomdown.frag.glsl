in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform bool uFirst;
vec3 tap(vec2 o) { return texture(uSource, vUv + o / vec2(textureSize(uSource, 0))).rgb; }
vec3 dimmed(vec2 o) {
  vec3 c = tap(o);
  return c / (1.0 + luminance(c) * 0.12);
}
void main() {
  vec3 c;
  if (uFirst) {
    // The source has this size already. Four reads between its pixels give a tent of three by three.
    c = 0.25 * (dimmed(vec2(-0.5)) + dimmed(vec2(0.5, -0.5)) + dimmed(vec2(-0.5, 0.5)) + dimmed(vec2(0.5)));
  } else {
    c = 0.125 * tap(vec2(0.0));
    c += 0.125 * (tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1)));
    c += 0.0625 * (tap(vec2(-2, 0)) + tap(vec2(2, 0)) + tap(vec2(0, 2)) + tap(vec2(0, -2)));
    c += 0.03125 * (tap(vec2(-2, -2)) + tap(vec2(2, -2)) + tap(vec2(-2, 2)) + tap(vec2(2, 2)));
  }
  outColor = vec4(c, 1.0);
}
