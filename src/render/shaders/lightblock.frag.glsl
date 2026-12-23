in float vHeight;
out vec4 outColor;
void main() {
  if (vHeight < 0.0) discard;
  outColor = vec4(vec3(30.0), 1.0);
}
