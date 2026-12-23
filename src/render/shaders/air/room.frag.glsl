// The lights around the jelly. Nobody sees them, but everything mirrors and bends them. The large one stands behind and
// above, so that jelly shines from inside and has a bright rim, and two coloured ones from the sides lift it off the dark.
in vec2 vUv;
out vec4 outColor;
uniform int uFace;

float pane(vec2 p, vec2 at, vec2 size, float round2, float soft) {
  vec2 q = abs(p - at) - size + round2;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - round2;
  return 1.0 - smoothstep(-soft, soft, d);
}

float glow(vec3 d, vec3 at, float narrow) { return exp(narrow * (dot(d, normalize(at)) - 1.0)); }

void main() {
  vec3 d = normalize(faceDirection(vUv, uFace));
  vec3 color = mix(vec3(0.030, 0.012, 0.10), vec3(0.055, 0.075, 0.24), smoothstep(-0.7, 0.3, d.y));
  color = mix(color, vec3(0.20, 0.25, 0.48), smoothstep(0.2, 1.0, d.y));
  color += vec3(1.45, 1.35, 1.32) * glow(d, vec3(-0.15, 0.40, -1.0), 4.0);
  color += vec3(3.4, 3.0, 2.7) * glow(d, vec3(-0.45, 0.95, -0.75), 12.0);
  color += vec3(0.10, 0.75, 1.35) * glow(d, vec3(-1.0, -0.25, -0.35), 7.0);
  color += vec3(1.45, 0.20, 0.75) * glow(d, vec3(1.0, -0.35, -0.3), 7.0);
  // A window over the shoulder makes the wet highlight.
  if (d.y > 0.05) {
    vec2 p = d.xz / d.y;
    color += vec3(15.0, 15.4, 16.5) * pane(p, vec2(-0.62, 0.62), vec2(0.46, 0.30), 0.16, 0.03);
    color += vec3(5.0, 5.6, 7.0) * pane(p, vec2(0.75, 0.9), vec2(0.12, 0.42), 0.1, 0.04);
  }
  outColor = vec4(color, 1.0);
}
