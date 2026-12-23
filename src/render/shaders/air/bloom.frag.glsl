// Half the size, softer. The first step takes light only where the picture is bright.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform bool uFirst;
vec3 tap(vec2 o) { return texture(uSource, vUv + o / vec2(textureSize(uSource, 0))).rgb; }
void main() {
  vec3 c = 0.25 * (tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1)));
  if (uFirst) {
    float peak = max(c.r, max(c.g, c.b));
    c *= c * (0.12 + 1.6 * smoothstep(0.7, 1.0, peak));
  }
  outColor = vec4(c, 1.0);
}
