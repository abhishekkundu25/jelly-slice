in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() {
  vec2 t = 1.0 / vec2(textureSize(uSource, 0));
  vec3 c = vec3(0.0);
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++)
      c += float((2 - abs(x)) * (2 - abs(y))) * texture(uSource, vUv + vec2(x, y) * t).rgb;
  outColor = vec4(c / 16.0, 1.0);
}
