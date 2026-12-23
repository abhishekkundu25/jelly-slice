// Bends every view ray that comes near the black hole and looks up the finished picture where it ends.
// Lengths inside `march` are in Schwarzschild radii, with the hole at the origin.
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSource;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uFrontNormal;
uniform mat4 uViewProjection;
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec3 uRayX;
uniform vec3 uRayY;
uniform vec2 uClip;
uniform float uFocusZ;
uniform vec3 uCenter;
uniform float uHorizon; // Schwarzschild radius in world units
uniform float uFeeding;
uniform float uClock;

const float REACH = 14.3;
const int STEPS = 56;
const float DISC_INNER = 2.7;
const float DISC_OUTER = 7.6;
const vec3 DISC_NORMAL = vec3(0.2588, 0.9659, 0.0);
const vec3 DISC_SIDE = vec3(0.9659, -0.2588, 0.0);

vec3 project(vec3 p) {
  vec4 clip = uViewProjection * vec4(p, 1.0);
  return vec3(clip.xy / clip.w * 0.5 + 0.5, clip.w);
}

float zOf(vec3 p) { return dot(p - uEye, uForward) - uFocusZ; }

float opaqueZ(vec2 uv) {
  float d = textureLod(uOpaqueDepth, uv, 0.0).r * 2.0 - 1.0;
  return 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - d * (uClip.y - uClip.x)) - uFocusZ;
}

float jellyZ(vec2 uv) { return textureLod(uFrontNormal, uv, 0.0).w; }

bool onScreen(vec2 uv) { return all(greaterThan(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0))); }

// Seen at a low angle the fine strands are thinner than a pixel, so `detail` fades them.
float gas(float angle, float rho, float detail) {
  vec2 round = vec2(cos(angle), sin(angle));
  float streaks = noise3(vec3(round * 2.2, rho * 3.1));
  float strands = noise3(vec3(round * 5.0 + 9.0, rho * 8.5));
  float fine = noise3(vec3(round * 9.0 + 31.0, rho * 19.0));
  return 0.5 * streaks + 0.32 * mix(0.5, strands, sqrt(detail)) + 0.18 * mix(0.5, fine, detail);
}

// Light and cover of the hot disc where a ray crosses it. The side that turns towards the eye is brighter.
vec4 disc(vec3 q, vec3 dir) {
  float rho = length(q);
  float inside = smoothstep(DISC_INNER, DISC_INNER + 0.35, rho) * (1.0 - smoothstep(DISC_OUTER * 0.5, DISC_OUTER, rho));
  if (inside <= 0.0) return vec4(0.0);
  vec3 forward = cross(DISC_NORMAL, DISC_SIDE);
  float angle = atan(dot(q, forward), dot(q, DISC_SIDE));
  // Inner gas overtakes outer gas, which would wind any pattern up for ever. Two copies that
  // restart in turn hide that.
  const float LIFE = 5.0;
  float speed = 1.9 * pow(DISC_INNER / rho, 1.5);
  float a = fract(uClock / LIFE), b = fract(uClock / LIFE + 0.5);
  float detail = smoothstep(0.08, 0.35, abs(dot(dir, DISC_NORMAL)));
  float pattern = mix(gas(angle - speed * a * LIFE, rho, detail), gas(angle - speed * b * LIFE + 2.0, rho, detail), abs(2.0 * a - 1.0));
  float density = smoothstep(0.24, 0.72, pattern + 0.1 * uFeeding);

  float beta = 0.62 * sqrt(DISC_INNER / rho);
  float towards = dot(cross(DISC_NORMAL, q) / rho, -dir);
  float shift = sqrt(1.0 - beta * beta) / (1.0 - beta * towards) * sqrt(1.0 - 1.0 / rho);
  float heat = pow(DISC_INNER / rho, 1.4) * shift;
  vec3 color = mix(vec3(1.0, 0.13, 0.015), vec3(1.0, 0.36, 0.06), smoothstep(0.08, 0.4, heat));
  color = mix(color, vec3(1.0, 0.68, 0.33), smoothstep(0.4, 0.95, heat));
  color = mix(color, vec3(0.95, 0.95, 1.0), smoothstep(0.95, 1.5, heat));
  float light = (4.2 + 9.0 * uFeeding) * pow(shift, 2.6) * pow(DISC_INNER / rho, 1.1) * (0.12 + 1.5 * density * density);
  return vec4(color * light, 0.97 * (0.45 + 0.55 * density)) * inside;
}

vec3 landscape(vec3 from, vec3 dir) {
  float far = dir.y < -0.0005 ? -from.y / dir.y : 1e3;
  vec3 target = from + dir * min(far, 24.0);
  vec3 uv = project(target);
  // The room behind the viewer would show as a bright glass ball below the hole.
  float ahead = smoothstep(-0.9, 0.35, dot(dir, uForward));
  vec3 away = min(surroundings(from, dir, mix(7.0, 4.0, ahead)), vec3(1.2)) * mix(0.12, 1.0, ahead);
  if (uv.z <= 0.1 || !onScreen(uv.xy)) return away;
  // What stands nearer than the hole cannot be behind it.
  if (min(opaqueZ(uv.xy), jellyZ(uv.xy)) < zOf(uCenter) - 2.0 * uHorizon) return away;
  float soft = min(0.06, 0.8 * distance(uv.xy, vUv) + 1e-4);
  vec2 border = smoothstep(vec2(0.0), vec2(soft), uv.xy) * smoothstep(vec2(0.0), vec2(soft), 1.0 - uv.xy);
  return mix(away, textureLod(uSource, uv.xy, 0.0).rgb, border.x * border.y);
}

void main() {
  vec4 plain = textureLod(uSource, vUv, 0.0);
  outColor = plain;
  vec3 dir = normalize(uForward + uRayX * (vUv.x * 2.0 - 1.0) + uRayY * (vUv.y * 2.0 - 1.0));
  vec3 eye = (uEye - uCenter) / uHorizon;
  float along = dot(eye, dir);
  float room = along * along - dot(eye, eye) + REACH * REACH;
  if (room <= 0.0) return;
  float enter = max(-along - sqrt(room), 0.0);
  if (-along + sqrt(room) <= 0.0) return;
  vec3 p = eye + dir * enter;
  float entry = zOf(uCenter + p * uHorizon);
  if (entry > opaqueZ(vUv)) return;

  // The hole shines through jelly that stands in front of it. `veil` is that jelly, and what the ray
  // gathered before it met the jelly is kept aside.
  bool veiled = entry > jellyZ(vUv);
  vec3 veil = plain.rgb;
  vec3 lightBefore = vec3(0.0);
  float throughBefore = 1.0;
  float sharpBefore = 0.0;

  vec3 v = dir;
  vec3 momentum = cross(p, v);
  float bend = 1.5 * dot(momentum, momentum);
  float closest = REACH;
  float before = -1.0, beforeJelly = -1.0;
  vec3 light = vec3(0.0);
  // The hole also drinks some of the light that passes further out. Without that the hot disc would
  // drown in the bright kitchen behind it.
  float aim = length(momentum);
  float through = mix(0.1, 1.0, smoothstep(2.0, REACH, aim) * (2.0 - smoothstep(2.0, REACH, aim)));
  float sharp = 0.0;
  bool found = false;
  for (int i = 0; i < STEPS; i++) {
    float r = length(p);
    closest = min(closest, r);
    if (r < 1.02) { through = min(through, 0.0); sharp = 1.0; found = true; break; }
    if (r > REACH + 0.01 && dot(p, v) > 0.0) break;
    float fade = 1.0 - r * r / (REACH * REACH);
    float stride = clamp(0.13 * r, 0.05, 1.2);
    v -= p * (bend * max(fade, 0.0) / (r * r * r * r * r)) * stride;
    vec3 next = p + v * stride;

    float above = dot(p, DISC_NORMAL), below = dot(next, DISC_NORMAL);
    if (above * below < 0.0) {
      vec4 gasHere = disc(mix(p, next, above / (above - below)), normalize(v));
      light += through * gasHere.rgb;
      sharp = max(sharp, through * gasHere.a);
      through *= 1.0 - gasHere.a;
    }

    vec3 world = uCenter + next * uHorizon;
    vec3 last = uCenter + p * uHorizon;
    if (world.y < 0.0) {
      vec3 uv = project(mix(last, world, last.y / (last.y - world.y)));
      light += through * (onScreen(uv.xy) ? textureLod(uSource, uv.xy, 0.0).rgb : landscape(last, normalize(v)));
      found = true;
      break;
    }
    vec3 uv = project(world);
    bool seen = onScreen(uv.xy);
    float thick = 2.5 * stride * uHorizon + 0.05;
    float depth = zOf(world) - opaqueZ(uv.xy);
    if (seen && depth > 0.0 && before < 0.0 && depth < thick) {
      uv = project(mix(last, world, before / (before - depth)));
      light += through * textureLod(uSource, uv.xy, 0.0).rgb;
      found = true;
      break;
    }
    before = depth;
    float depthJelly = zOf(world) - jellyZ(uv.xy);
    if (seen && !veiled && depthJelly > 0.0 && beforeJelly < 0.0 && depthJelly < thick) {
      uv = project(mix(last, world, beforeJelly / (beforeJelly - depthJelly)));
      veil = textureLod(uSource, uv.xy, 0.0).rgb;
      veiled = true;
      lightBefore = light;
      throughBefore = through;
      sharpBefore = sharp;
      light = vec3(0.0);
      through = 1.0;
      sharp = 0.0;
    }
    beforeJelly = depthJelly;
    p = next;
  }
  if (!found) light += through * landscape(uCenter + p * uHorizon, normalize(v));

  // Light that circled the hole before it came here draws a thin ring around the shadow.
  if (closest > 1.02) {
    float ring = exp(-max(closest - 1.5, 0.0) * 13.0);
    light += ring * vec3(1.0, 0.78, 0.5) * (2.6 + 4.0 * uFeeding);
    sharp = max(sharp, ring);
  }
  if (veiled) {
    vec3 tint = veil / max(max(veil.r, veil.g), max(veil.b, 0.05));
    light = lightBefore + throughBefore * mix(veil, light * tint, 0.8 * sharp);
    sharp = max(sharp, sharpBefore);
  }
  outColor = vec4(light, 1.0 - smoothstep(0.0, 0.35, sharp));
}
