in vec2 vAt;
in vec3 vLight;
out vec4 outColor;
void main() {
  float d = dot(vAt, vAt);
  outColor = vec4(vLight * (exp(-14.0 * d) + 0.10 * exp(-3.0 * d) * (1.0 - smoothstep(0.6, 1.0, d))), 0.0);
}
