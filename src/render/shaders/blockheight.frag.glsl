// Height of a tool, with no normal, since light does not refract through it.
in float vHeight;
out vec4 outColor;
void main() {
  if (vHeight < 0.0) discard;
  outColor = vec4(0.0, 0.0, 0.0, vHeight);
}
