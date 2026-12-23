// The time stone. The gem is a convex solid that is traced exactly. The rings are flat bands of light
// that lie in tilted planes around it, partly before and partly behind the gem.
in vec3 vWorld;
out vec4 outColor;
uniform samplerCube uEnvironment;
uniform vec3 uEye;
uniform vec3 uCenter;
uniform mat3 uFacing;
uniform float uExtent;
uniform float uPixel; // width of a pixel at distance 1
uniform float uTurn;
uniform float uPower;

const float IOR = 1.57;
const float GEM = 0.122;
const vec3 GREEN = vec3(0.05, 1.0, 0.36);
const vec3 PALE = vec3(0.62, 1.0, 0.74);

struct Hit {
  float t;
  vec3 normal;
  float edge; // distance to the next facet, in gem sizes
};

// Tall octagon with stepped facets: a table in front, two steps of crown, a girdle and two of pavilion.
void clip(vec3 n, float d, vec3 o, vec3 v, inout Hit enter, inout Hit leave) {
  float along = dot(v, n);
  float t = (d - dot(o, n)) / along;
  if (abs(along) < 1e-5) return;
  if (along < 0.0) {
    if (t > enter.t) { enter.edge = t - enter.t; enter.t = t; enter.normal = n; }
    else enter.edge = min(enter.edge, enter.t - t);
  } else {
    if (t < leave.t) { leave.edge = leave.t - t; leave.t = t; leave.normal = n; }
    else leave.edge = min(leave.edge, t - leave.t);
  }
}

void trace(vec3 o, vec3 v, out Hit enter, out Hit leave) {
  enter = Hit(-1e3, vec3(0.0), 1e3);
  leave = Hit(1e3, vec3(0.0), 1e3);
  clip(vec3(0.0, 0.0, 1.0), 0.40, o, v, enter, leave);
  clip(vec3(0.0, 0.0, -1.0), 0.66, o, v, enter, leave);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * PI / 4.0;
    vec2 side = vec2(cos(a), sin(a));
    float reach = (i & 1) == 1 ? 0.98 : (i & 2) == 2 ? 1.22 : 0.80;
    clip(vec3(side, 0.0), reach, o, v, enter, leave);
    clip(normalize(vec3(side, 0.72)), (reach + 0.055) * 0.8115, o, v, enter, leave);
    clip(normalize(vec3(side, 1.7)), (reach + 0.42) * 0.507, o, v, enter, leave);
    clip(normalize(vec3(side, -0.75)), (reach + 0.07) * 0.8, o, v, enter, leave);
    clip(normalize(vec3(side, -1.35)), (reach + 0.33) * 0.5952, o, v, enter, leave);
  }
}

float fresnel(float c, float eta) {
  float g = eta * eta - 1.0 + c * c;
  if (g <= 0.0) return 1.0;
  g = sqrt(g);
  float a = (g - c) / (g + c), b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

mat3 pose() {
  float yaw = 0.55 * sin(uTurn * 0.55) + 0.25, pitch = -0.2 + 0.16 * sin(uTurn * 0.37 + 1.0), roll = 0.1 * sin(uTurn * 0.31);
  mat3 ry = mat3(cos(yaw), 0, -sin(yaw), 0, 1, 0, sin(yaw), 0, cos(yaw));
  mat3 rx = mat3(1, 0, 0, 0, cos(pitch), sin(pitch), 0, -sin(pitch), cos(pitch));
  mat3 rz = mat3(cos(roll), sin(roll), 0, -sin(roll), cos(roll), 0, 0, 0, 1);
  return uFacing * rz * ry * rx;
}

vec3 room(vec3 d, float lod) { return min(textureLod(uEnvironment, d, lod).rgb, vec3(14.0)); }

// Fire in the middle of the gem, gathered along a ray inside it.
vec3 fire(vec3 o, vec3 v, float len) {
  float along = clamp(-dot(o, v), 0.0, len);
  float miss = length((o + v * along) * vec3(1.0, 0.72, 1.3));
  float beat = 0.88 + 0.12 * sin(uTurn * 1.7);
  float core = exp(-miss * miss * 9.0) * (0.34 + 4.2 * uPower) + exp(-miss * miss * 90.0) * (0.9 + 16.0 * uPower);
  float wisp = noise3((o + v * along) * 5.0 + vec3(0.0, uTurn * 0.6, 0.0));
  return mix(GREEN, PALE, 0.55 * exp(-miss * miss * 40.0)) * core * beat * (0.55 + 0.9 * wisp);
}

vec4 gem(vec3 eye, vec3 dir, float pixel) {
  mat3 frame = pose();
  vec3 o = eye * frame / GEM, v = dir * frame;
  Hit enter, leave;
  trace(o, v, enter, leave);
  float inside = leave.t - enter.t;
  if (inside <= 0.0) return vec4(0.0);
  vec3 p = o + v * enter.t;
  vec3 n = enter.normal;
  float reflectance = fresnel(-dot(v, n), IOR);
  vec3 color = reflectance * room(frame * reflect(v, n), 1.5);
  // Worn facet edges catch the light.
  color += PALE * smoothstep(0.022, 0.004, enter.edge) * (0.16 + 1.1 * uPower);

  vec3 carried = vec3(1.0 - reflectance);
  v = refract(v, n, 1.0 / IOR);
  for (int i = 0; i < 5; i++) {
    trace(p, v, enter, leave);
    vec3 passed = exp(-leave.t * vec3(2.6, 0.22, 1.25));
    color += carried * fire(p, v, leave.t) * (i == 0 ? 0.8 : 0.35);
    carried *= passed;
    p += v * leave.t;
    float kept = fresnel(dot(v, leave.normal), 1.0 / IOR);
    if (kept < 0.999) color += carried * (1.0 - kept) * room(frame * refract(v, -leave.normal, IOR), 2.0) * vec3(0.75, 1.0, 0.85);
    carried *= kept;
    v = reflect(v, leave.normal);
    p -= leave.normal * 1e-4;
  }
  color += carried * GREEN * 0.25;
  return vec4(color, smoothstep(0.0, 2.0 * pixel / GEM, inside));
}

float line(float d, float halfWidth, float pixel) {
  float w = max(halfWidth, 0.7 * pixel);
  return (1.0 - smoothstep(w - 0.7 * pixel, w + 0.7 * pixel, abs(d))) * halfWidth / w;
}

float segment(vec2 p, vec2 a, vec2 b) {
  vec2 d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}

// Small signs built from strokes, arcs and dots. `p` runs from -1 to 1 in both directions.
float glyph(vec2 p, float pick, float pixel) {
  float side = fract(pick * 7.13) < 0.5 ? 1.0 : -1.0;
  p.y *= side;
  float kind = floor(pick * 7.0);
  float d;
  if (kind < 1.0) d = min(abs(length(p) - 0.62), length(p) - 0.12);
  else if (kind < 2.0) d = min(min(segment(p, vec2(-0.6, -0.5), vec2(0.0, 0.62)), segment(p, vec2(0.0, 0.62), vec2(0.6, -0.5))), segment(p, vec2(-0.6, -0.5), vec2(0.6, -0.5)));
  else if (kind < 3.0) d = min(p.y > -0.2 ? abs(length(p - vec2(0.0, -0.2)) - 0.6) : 9.0, min(segment(p, vec2(-0.6, -0.55), vec2(0.6, -0.55)), length(p - vec2(0.0, 0.0)) - 0.12));
  else if (kind < 4.0) d = min(abs(abs(p.x) + abs(p.y) - 0.68) * 0.71, segment(p, vec2(0.0, -0.3), vec2(0.0, 0.3)));
  else if (kind < 5.0) d = min(min(segment(p, vec2(-0.5, -0.65), vec2(-0.5, 0.65)), segment(p, vec2(0.0, -0.65), vec2(0.0, 0.2))), min(segment(p, vec2(0.5, -0.65), vec2(0.5, 0.65)), length(p - vec2(0.0, 0.55)) - 0.1));
  else if (kind < 6.0) d = min(abs(length(p) - 0.62), segment(p, vec2(-0.44, -0.44), vec2(0.44, 0.44)));
  else d = min(segment(p, vec2(-0.6, 0.6), vec2(0.6, 0.6)), min(segment(p, vec2(-0.6, 0.6), vec2(0.6, -0.6)), segment(p, vec2(0.6, -0.6), vec2(-0.6, -0.6))));
  return line(d, 0.075, pixel);
}

// Brightness of one ring at a point of its plane, `rho` from the middle at `angle`.
float ringPattern(int ring, float rho, float angle, float radius, float pixel) {
  float s = rho - radius;
  float sum = 0.0;
  if (ring == 0) {
    float tick = fract(angle * 60.0 / (2.0 * PI)) - 0.5;
    float hour = abs(fract(angle * 12.0 / (2.0 * PI)) - 0.5) * 2.0 * PI / 12.0 * rho;
    float minute = abs(tick) * 2.0 * PI / 60.0 * rho;
    sum += line(s, 0.0011, pixel);
    sum += line(minute, 0.0009, pixel) * step(0.004, s) * step(s, 0.013);
    sum += line(hour, 0.0017, pixel) * step(-0.011, s) * step(s, 0.02);
    sum += 0.6 * line(s - 0.024, 0.0007, pixel);
  } else if (ring == 1) {
    const float CELLS = 18.0;
    float turn = angle * CELLS / (2.0 * PI);
    float cell = floor(turn);
    float size = 0.021;
    vec2 p = vec2((fract(turn) - 0.5) * 2.0 * PI / CELLS * rho, s) / size;
    if (max(abs(p.x), abs(p.y)) < 1.0) sum += glyph(p, hash12(vec2(cell, 3.0)), pixel / size);
    sum += line(abs(s) - 0.029, 0.0010, pixel);
    float gap = abs(fract(turn + 0.5) - 0.5) * 2.0 * PI / CELLS * rho;
    sum += 0.8 * (1.0 - smoothstep(0.0022, 0.0022 + pixel, length(vec2(gap, s))));
  } else {
    sum += line(s, 0.0012, pixel);
    float turn = angle * 24.0 / (2.0 * PI);
    float dash = hash12(vec2(floor(turn), 11.0));
    sum += 0.9 * line(s - 0.016, 0.0022, pixel) * step(fract(turn), 0.25 + 0.6 * dash) * step(0.25, dash);
    sum += 0.5 * line(s + 0.012, 0.0006, pixel);
    float gem = fract(angle * 6.0 / (2.0 * PI) + 0.5) - 0.5;
    vec2 q = abs(vec2(gem * 2.0 * PI / 6.0 * rho, s));
    sum += line(q.x * 1.6 + q.y - 0.02, 0.0018, pixel) + 0.8 * (1.0 - smoothstep(0.005, 0.005 + pixel, q.x * 1.6 + q.y));
    // Chords from rim to rim weave a star between this ring and the next one inwards.
    if (s < 0.0) {
      float star = 0.0;
      for (int i = 0; i < 12; i++) {
        float a = angle - float(i) * PI / 6.0;
        star = max(star, line(rho * cos(a) - radius * 0.8660, 0.0006, pixel));
      }
      sum += 0.4 * star;
    }
  }
  return sum;
}

vec4 over(vec4 front, vec4 back) { return front + back * (1.0 - front.a); }

void main() {
  vec3 eye = uEye - uCenter;
  vec3 dir = normalize(vWorld - uEye);
  float reach = length(eye);
  float pixel = uPixel * reach;

  vec4 before = vec4(0.0), behind = vec4(0.0);
  for (int ring = 0; ring < 3; ring++) {
    float k = float(ring);
    float way = ring == 1 ? -1.0 : 1.0;
    float radius = ring == 0 ? mix(0.178, 0.245, uPower) : ring == 1 ? mix(0.236, 0.375, uPower) : mix(0.292, 0.535, uPower);
    float lean = mix(0.62, 0.36, uPower) - 0.07 * k;
    float swing = way * uTurn * (0.21 + 0.06 * k) + k * 2.2;
    vec3 normal = normalize(vec3(sin(lean) * cos(swing), sin(lean) * sin(swing), cos(lean)));
    vec3 across = normalize(cross(vec3(0.0, 1.0, 0.0), normal));
    vec3 up = cross(normal, across);
    vec3 o = eye * uFacing, v = dir * uFacing;
    float t = -dot(o, normal) / dot(v, normal);
    vec3 q = o + v * t;
    float rho = length(q);
    if (rho > radius + 0.09 || rho < radius * 0.75 - 0.05) continue;
    float spin = way * uTurn * (1.0 - 0.22 * k);
    float angle = atan(dot(q, up), dot(q, across));
    float wide = pixel / mix(1.0, abs(dot(v, normal)), 0.6);
    float strokes = ringPattern(ring, rho, angle - spin, radius, wide);
    // A bright front runs around each ring and trails off behind.
    float trail = fract((angle * -way + 1.9 * way * spin) / (2.0 * PI) + k * 0.37);
    float comet = exp(-trail * 7.0);
    float haze = exp(-pow((rho - radius) / (0.016 + 0.012 * uPower), 2.0));
    float light = (0.75 + 3.4 * uPower) * (0.75 + 2.2 * comet);
    vec3 color = mix(GREEN, PALE, 0.08 + 0.5 * comet) * strokes * light + GREEN * haze * (0.03 + 0.34 * uPower) * (0.4 + comet);
    float cover = clamp(strokes * (0.8 + 0.15 * uPower) + 0.25 * haze * uPower, 0.0, 0.95);
    if (t < reach) before = over(vec4(color, cover), before);
    else behind = over(vec4(color, cover), behind);
  }

  // Glow in the air around the gem.
  float near = length(cross(eye, dir));
  float air = exp(-near * near * 95.0) * (0.10 + 1.3 * uPower) + exp(-near * 7.5) * 0.45 * uPower;
  air *= 1.0 - smoothstep(0.7, 1.0, near / uExtent);
  vec4 glow = vec4(GREEN * air, clamp(0.35 * air, 0.0, 0.6));

  outColor = over(before, over(gem(eye, dir, pixel), over(behind, glow)));
}
