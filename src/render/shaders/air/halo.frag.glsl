in vec2 vAt;
flat in int vKind;
flat in vec3 vLight;
out vec4 outColor;
uniform float uClock;
uniform float uPulse;
uniform float uCalm;
void main() {
  float d = length(vAt), edge = 1.0 - smoothstep(0.55, 1.0, d), angle = atan(vAt.y, vAt.x);
  vec3 light;
  if (vKind == HAZARD) {
    // A hard ring that runs outwards, unlike anything soft around it.
    float ring = exp(-pow((d - mix(0.34, 0.80, 1.0 - pow(1.0 - uPulse, 2.0))) * 34.0, 2.0)) * pow(1.0 - uPulse, 1.5);
    light = vec3(1.0, 0.10, 0.03) * ((0.30 + 0.35 * exp(-3.0 * uPulse)) * exp(-7.0 * d * d) + 0.8 * ring);
  } else if (vKind == BREATH) light = vLight * exp(-5.0 * d * d);
  else if (vKind == WHOLE) light = vec3(0.34, 0.95, 0.90) * uCalm * 0.62 * exp(-6.5 * d * d);
  else {
    float rays = pow(0.5 + 0.5 * sin(angle * 9.0 + uClock * 0.6), 3.0) + pow(0.5 + 0.5 * sin(angle * 14.0 - uClock * 0.43 + 1.0), 4.0);
    vec3 tint = vKind == RAINBOW ? 0.55 + 0.45 * cos(6.2832 * (angle / 6.2832 + uClock * 0.12) + vec3(0.0, 2.1, 4.2)) : vKind == GOLD ? vec3(1.0, 0.62, 0.16) : vec3(1.0, 0.25, 0.36);
    light = tint * (0.50 * exp(-7.0 * d * d) + 0.28 * rays * exp(-3.6 * d));
  }
  outColor = vec4(light * edge, 0.0);
}
