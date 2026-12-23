// A finger drawn through light: a white core that is sharp, colour close to it, and a glow that fades. Around the core it
// takes some light away, or nobody would see it on milk.
in vec4 vAt;
out vec4 outColor;
uniform float uHeat;
uniform float uTime;
void main() {
  float d = abs(vAt.x), wide = max(vAt.y, 1e-4), tail = 1.0 - vAt.z;
  vec3 cold = mix(vec3(0.16, 0.50, 1.0), vec3(0.62, 0.34, 1.0), smoothstep(0.0, 0.45, uHeat));
  vec3 color = mix(mix(cold, vec3(1.0, 0.30, 0.50), smoothstep(0.35, 0.75, uHeat)), vec3(1.0, 0.72, 0.22), smoothstep(0.7, 1.0, uHeat));
  color = mix(color, cold * 0.8 + 0.1 * color, 0.6 * vAt.z);
  float core = exp(-1.7 * pow(d / (0.62 * wide), 2.0)), near = exp(-pow(d / (1.7 * wide), 2.0)), far = exp(-d / (2.0 * wide)) * (1.0 - smoothstep(0.35, 0.95, abs(vAt.w)));
  // Threads of light that wind around it and come apart towards its end.
  float threads = 0.0;
  for (int i = 0; i < 3; i++) {
    float k = float(i), at = wide * (0.55 + 1.5 * vAt.z) * sin(vAt.z * (7.0 + 2.0 * k) - uTime * (17.0 + 5.0 * k) + 2.1 * k);
    threads += exp(-pow((vAt.x - at) / (0.16 * wide + fwidth(vAt.x)), 2.0));
  }
  threads *= smoothstep(0.06, 0.35, vAt.z) * tail;
  vec3 body = mix(vec3(1.0), 0.45 + 0.75 * color, smoothstep(0.10, 0.85, vAt.z));
  vec3 light = core * body + near * color * 0.85 * tail + far * color * (0.34 + 0.25 * uHeat) * tail + threads * (0.35 + 0.65 * color) * 0.55;
  outColor = vec4(light, clamp(max(core, 0.60 * near), 0.0, 1.0) * smoothstep(0.0, 0.3, tail));
}
