// The honed stone smears reflections, mostly along the line of sight.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() {
  vec2 size = vec2(textureSize(uSource, 0));
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 24; i++) {
    float r = sqrt((float(i) + 0.5) / 24.0) * 0.022;
    float a = float(i) * 2.399963;
    sum += texture(uSource, vUv + vec2(cos(a) * size.y / size.x * 0.8, sin(a) * 1.2) * r);
  }
  outColor = sum / 24.0;
}
