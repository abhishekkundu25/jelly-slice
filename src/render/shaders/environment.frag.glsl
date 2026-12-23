in vec2 vUv;
out vec4 outColor;
uniform int uFace;
uniform vec3 uToKey;
uniform float uWindow;
uniform bool uTableBelow;

float box(vec2 p, vec2 centre, vec2 halfSize, float soft) {
  vec2 q = abs(p - centre) - halfSize;
  return (1.0 - smoothstep(-soft, soft, q.x)) * (1.0 - smoothstep(-soft, soft, q.y));
}

// A wall window seen on the plane one unit away from the viewer.
float panes(vec2 p, vec2 centre, vec2 halfSize) {
  float glass = box(p, centre, halfSize, 0.012);
  vec2 q = (p - centre) / halfSize;
  float bars = smoothstep(0.035, 0.055, abs(q.x)) * smoothstep(0.03, 0.045, abs(q.y - 0.28));
  return glass * bars;
}

// Oak floor with patches of window light, only ever seen far out of focus.
vec3 floorBelow(vec3 d) {
  vec2 p = d.xz / max(-d.y, 0.05);
  vec3 oak = mix(vec3(0.36, 0.265, 0.185), vec3(0.47, 0.36, 0.26), noise3(vec3(p * 0.6, 2.0)));
  float sun = smoothstep(0.5, 0.75, noise3(vec3(p.x * 0.35 + p.y * 0.2, p.y * 0.22, 7.0)));
  return oak * (0.8 + 1.1 * sun);
}

void main() {
  vec3 d = normalize(faceDirection(vUv, uFace));
  float up = d.y;
  vec3 wall = mix(vec3(0.84, 0.735, 0.61), vec3(0.86, 0.82, 0.76), smoothstep(-0.05, 0.55, up));
  vec3 color = mix(wall, vec3(0.86, 0.865, 0.87), smoothstep(0.5, 0.8, up));

  vec3 wallNormal = normalize(vec3(uToKey.x, 0.0, uToKey.z));
  vec3 wallRight = vec3(-wallNormal.z, 0.0, wallNormal.x);
  float facing = dot(d, wallNormal);

  color *= 0.78 + 0.22 * smoothstep(-0.9, 0.9, -facing);
  color *= 1.0 - 0.26 * exp(-pow((up - 0.02) / 0.16, 2.0));

  if (facing > 0.05) {
    vec2 p = vec2(dot(d, wallRight), d.y) / facing;
    vec3 sky = mix(vec3(1.0, 0.97, 0.90) * 0.55, vec3(0.93, 0.97, 1.0), smoothstep(0.35, 1.15, p.y));
    float leaves = noise3(vec3(p * 5.0, 1.0)) * 0.6 + noise3(vec3(p * 13.0, 5.0)) * 0.4;
    float garden = smoothstep(-0.10, 0.10, 0.62 + 0.45 * (leaves - 0.5) + 0.12 * sin(p.x * 3.0) - p.y);
    sky = mix(sky, vec3(0.23, 0.27, 0.18) * (0.35 + 0.9 * leaves), garden * 0.85);
    float glow = exp(-2.2 * length((p - vec2(0.0, 0.85)) * vec2(1.0, 0.75)));
    color += glow * vec3(0.9, 0.86, 0.8);
    color = mix(color, sky * uWindow, panes(p, vec2(0.0, 0.86), vec2(0.40, 0.56)));
    color = mix(color, sky * uWindow * 0.45, panes(p, vec2(1.75, 0.86), vec2(0.40, 0.56)));
  } else if (facing < -0.05) {
    vec2 p = vec2(dot(d, wallRight), d.y) / -facing;
    color += 0.9 * exp(-1.6 * length(p - vec2(0.3, 0.9)));
    color = mix(color, vec3(9.0, 8.7, 8.2), box(p, vec2(0.3, 0.95), vec2(0.42, 0.5), 0.05));
  }

  // Steel only reads as steel when it has something dark to mirror.
  if (uTableBelow) color *= 1.0 - 0.8 * exp(-pow((up - 0.1) / 0.17, 2.0));
  vec3 below = uTableBelow ? vec3(0.62, 0.60, 0.57) : floorBelow(d);
  color = mix(below, color, smoothstep(-0.2, -0.02, up));
  outColor = vec4(color, 1.0);
}
