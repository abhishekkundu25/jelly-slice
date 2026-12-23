in vec2 vAt;
flat in int vKind;
flat in vec3 vLight;
out vec4 outColor;
uniform float uClock;
uniform float uPulse;
uniform float uCalm;
uniform float uHold; // how many jellies the star would catch now
void main() {
  float d = length(vAt), edge = 1.0 - smoothstep(vKind == RAINBOW ? 0.85 : 0.55, 1.0, d), angle = atan(vAt.y, vAt.x);
  vec3 light;
  if (vKind == HAZARD) {
    // A hard ring that runs outwards, unlike anything soft around it, from the moment on from which it counts. The light
    // is how far the ring has come, how much is left of the first flare, and whether it counts.
    float pulse = vLight.x, flare = vLight.y;
    float ring = exp(-pow((d - mix(0.34, 0.80, 1.0 - pow(1.0 - pulse, 2.0))) * 34.0, 2.0)) * pow(1.0 - pulse, 1.5);
    light = vLight.z * vec3(1.0, 0.10, 0.03) * ((0.30 + 0.35 * exp(-3.0 * pulse)) * exp(-7.0 * d * d) + 0.8 * ring);
    light += flare * flare * vec3(1.4, 0.55, 0.22) * exp(-6.0 * d * d);
    light += (1.0 - vLight.z) * vec3(0.05, 0.07, 0.16) * exp(-7.0 * d * d);
  } else if (vKind == BREATH) light = vLight * exp(-5.0 * d * d);
  else if (vKind == WHOLE) light = vec3(0.34, 0.95, 0.90) * uCalm * 0.62 * exp(-6.5 * d * d);
  else {
    float rays = pow(0.5 + 0.5 * sin(angle * 9.0 + uClock * 0.6), 3.0) + pow(0.5 + 0.5 * sin(angle * 14.0 - uClock * 0.43 + 1.0), 4.0);
    vec3 tint = vKind == RAINBOW ? 0.55 + 0.45 * cos(6.2832 * (angle / 6.2832 + uClock * 0.12) + vec3(0.0, 2.1, 4.2)) : vKind == GOLD ? vec3(1.0, 0.62, 0.16) : vec3(1.0, 0.25, 0.36);
    light = tint * (0.50 * exp(-7.0 * d * d) + 0.28 * rays * exp(-3.6 * d));
    if (vKind == RAINBOW) {
      // One beam for each, up to five. They come one after the other, clockwise from the top.
      light *= 1.0 - 0.10 * uHold;
      float turn = fract((1.5707963 - angle) / 6.2831853 + 0.1), beam = floor(turn * 5.0), off = (fract(turn * 5.0) - 0.5) * 6.2831853 / 5.0 * d;
      float lit = clamp(uHold - beam, 0.0, 1.0), wide = 0.055 * (1.0 - 0.75 * d);
      light += lit * vec3(1.0, 0.86, 0.50) * (1.5 * exp(-pow(off / wide, 2.0)) + 0.30 * exp(-abs(off) * 16.0)) * smoothstep(1.0, 0.82, d) * (0.92 + 0.08 * sin(uClock * 9.0 + beam));
    }
  }
  outColor = vec4(light * edge, 0.0);
}
