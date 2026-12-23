in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() {
  vec4 centre = texture(uSource, vUv);
  float own = centre.a;
  // The grade ignores a blur below this.
  if (abs(own) < 0.0012) {
    outColor = vec4(centre.rgb, abs(own));
    return;
  }
  vec2 size = vec2(textureSize(uSource, 0));
  vec2 aspect = vec2(size.y / size.x, 1.0);
  float radius = abs(own);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 28; i++) {
    float r = sqrt((float(i) + 0.5) / 28.0) * radius;
    float a = float(i) * 2.399963;
    vec4 tap = texture(uSource, vUv + vec2(cos(a), sin(a)) * r * aspect);
    float w = tap.a < own - 0.001 ? smoothstep(0.0, 1.0, abs(tap.a) / max(r, 1e-5)) : 1.0;
    w = max(w, 0.001);
    sum += w * min(tap.rgb, vec3(12.0));
    total += w;
  }
  outColor = vec4(sum / total, abs(own));
}
