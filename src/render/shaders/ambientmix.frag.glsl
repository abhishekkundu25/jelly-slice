in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTight;
uniform sampler2D uWide;
void main() {
  outColor = vec4(0.45 * texture(uTight, vUv).rgb + 0.55 * texture(uWide, vUv).rgb, 1.0);
}
