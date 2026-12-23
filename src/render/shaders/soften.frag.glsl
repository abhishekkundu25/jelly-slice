// Convolves the room with the lobe of a honed surface.
in vec2 vUv;
out vec4 outColor;
uniform int uFace;
uniform samplerCube uSource;

void main() {
  vec3 d = normalize(faceDirection(vUv, uFace));
  vec3 u = normalize(cross(abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), d));
  vec3 v = cross(d, u);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 400; i++) {
    float cosine = pow(1.0 - (float(i) + 0.5) / 400.0, 1.0 / 26.0);
    float sine = sqrt(1.0 - cosine * cosine);
    float a = float(i) * 2.399963;
    sum += textureLod(uSource, d * cosine + (u * cos(a) + v * sin(a)) * sine, 4.0).rgb;
  }
  outColor = vec4(sum / 400.0, 1.0);
}
