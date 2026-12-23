in vec3 vEnergy;
out vec4 outColor;
void main() {
  vec2 d = (gl_PointCoord - 0.5) * 2.0;
  float k = max(1.0 - dot(d, d), 0.0);
  outColor = vec4(vEnergy * k * k, 1.0);
}
