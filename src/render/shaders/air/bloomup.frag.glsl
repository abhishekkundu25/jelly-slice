in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform float uGain;
void main() {
  vec2 t = 1.0 / vec2(textureSize(uSource, 0));
  vec3 c = 0.25 * (texture(uSource, vUv + t * vec2(0.5, 1.0)).rgb + texture(uSource, vUv + t * vec2(-1.0, 0.5)).rgb + texture(uSource, vUv + t * vec2(-0.5, -1.0)).rgb + texture(uSource, vUv + t * vec2(1.0, -0.5)).rgb);
  outColor = vec4(c * uGain, 1.0);
}
