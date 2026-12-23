in vec2 vAt;
flat in vec3 vColor;
flat in vec2 vTime;
flat in int vKind;
out vec4 outColor;
void main() {
  float d = length(vAt), t = vTime.x;
  vec4 c = vec4(0.0);
  if (vKind == 0) {
    // A drop with light behind it: bright below, a spark of the window above.
    float cover = 1.0 - smoothstep(0.86, 1.0, d);
    vec3 body = vColor * (0.62 + 0.70 * smoothstep(0.4, -0.9, vAt.y));
    body += 0.95 * (1.0 - smoothstep(0.12, 0.30, length(vAt - vec2(-0.32, 0.38))));
    c = vec4(body, 1.0) * cover;
  } else if (vKind == 1) {
    // Closes from its ends to the middle.
    float open = 1.0 - smoothstep(0.0, 1.0, t), x = abs(vAt.x), lens = max(1.0 - x * x, 0.0) * open, y = abs(vAt.y);
    float core = smoothstep(0.16 * lens + 0.02, 0.05 * lens, y) * smoothstep(0.0, 0.2, lens), glow = exp(-y * 5.0 / max(lens, 0.05)) * lens * (1.0 - smoothstep(0.7, 1.0, y));
    c = vec4(mix(vColor, vec3(1.0), 0.8) * core + vColor * 0.75 * glow, 0.8 * core);
  } else if (vKind == 2) {
    float thick = mix(0.07, 0.008, t), ring = exp(-pow((d - 0.93 + thick) / thick, 2.0));
    c = vec4(vColor * ring * pow(1.0 - t, 1.6), 0.0);
  } else if (vKind == 3) {
    float light = exp(-9.0 * vAt.y * vAt.y) * (1.0 - vAt.x * vAt.x);
    light *= smoothstep(1.0, 0.4, abs(vAt.y));
    c = vec4(mix(vColor, vec3(1.0), 0.6 * light) * light * (1.0 - t * t), 0.0);
  } else if (vKind == 5) {
    vec2 q = abs(vAt);
    float open2 = (1.0 - t) * (1.0 - smoothstep(0.75, 1.0, d)), light = exp(-60.0 * q.x * q.y / (0.05 + d) - 3.2 * d) + 1.4 * exp(-60.0 * d * d);
    c = vec4(mix(vColor * 1.15, vec3(1.0), smoothstep(1.2, 2.2, light)) * min(light, 1.3) * open2, 0.0);
  } else if (vKind == 6) {
    float bow = 0.72 * (1.0 - vAt.x * vAt.x) - 0.12, off = abs(vAt.y - bow) * vTime.y, ends = smoothstep(1.0, 0.85, abs(vAt.x)) * (1.0 - t);
    c = vec4(mix(vColor, vec3(1.0), exp(-3.0 * off * off)) * (exp(-1.6 * off * off) + 0.3 * exp(-0.7 * off)) * ends, 0.6 * exp(-2.0 * off * off) * ends);
  } else {
    float inside = smoothstep(1.0, 0.55, d) * pow(1.0 - t, 1.3), ember = exp(-pow((d - 0.86) * 14.0, 2.0)) * (1.0 - t);
    c = vec4(vColor * ember, 0.72 * inside);
  }
  outColor = c;
}
