in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec2 uStep;
uniform bool uFirst;
void main() {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float w = exp(-float(i * i) / 24.0);
    vec4 s = texture(uSource, vUv + uStep * float(i));
    sum += w * (uFirst ? exp(-0.55 * max(s.rgb, 0.0) - 0.45 * min(s.w, 1.0)) : s.rgb);
    total += w;
  }
  outColor = vec4(sum / total, 1.0);
}
