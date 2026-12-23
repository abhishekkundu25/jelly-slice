// Shades one layer of jelly over everything behind it, by tracing the refracted ray through the
// peeled front and back interfaces.
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uFrontNormal;
uniform sampler2D uFrontRest;
uniform sampler2D uBackNormal;
uniform sampler2D uBackRest;
uniform sampler2D uFaces; // depths of the front and back above
uniform sampler2D uNextFront;
uniform sampler2D uNextBack;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uScene;
uniform sampler2D uPicture; // the previous finished frame, for pieces that stand beside this one
uniform sampler2D uLightNear;
uniform sampler2D uLightDepth;
uniform mat4 uViewProjection;
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec3 uRayX;
uniform vec3 uRayY;
uniform vec2 uClip;
uniform float uFocusZ;
uniform vec3 uToKey;
uniform bool uToolPresent;
uniform bool uLiquidLater; // whether liquid.frag draws loose liquid over this
#ifdef PANE
// The targets of the jelly are only as large as it is on screen. Rays are followed in coordinates of this pane.
uniform mat4 uToPane; // from the world to clip coordinates of the pane
uniform vec4 uOnScreen; // from a place in the pane to the same on screen, as a scale and a shift
uniform vec4 uLast; // the same to uPicture
uniform vec4 uNext; // the same to the targets of the next layer, which can have half the resolution
uniform vec4 uEdge; // lowest and highest corner of the screen, seen from the pane
uniform vec2 uScreen; // pixels across the whole screen at the resolution of this layer
uniform ivec2 uCorner; // where the targets of this layer begin, and where the one that is drawn does
uniform ivec2 uTargetCorner;
#define TO_CLIP uToPane
#define LOW uEdge.xy
#define HIGH uEdge.zw
vec2 onScreen(vec2 uv) { return uv * uOnScreen.xy + uOnScreen.zw; }
vec2 inPicture(vec2 uv) { return uv * uLast.xy + uLast.zw; }
vec2 inNext(vec2 uv) { return uv * uNext.xy + uNext.zw; }
#else
#define TO_CLIP uViewProjection
#define LOW vec2(0.0)
#define HIGH vec2(1.0)
#define onScreen(uv) uv
#define inPicture(uv) uv
#define inNext(uv) uv
#endif
uniform vec4 uJellyArea; // the same of all jelly, with a margin
uniform vec4 uTexture[MEDIA]; // haze, bubbles, anisotropy, how much stronger drops and crumbs are coloured

const float IOR = 1.36;
const int DROP = 3;
// Jelly around a liquid is clearer, so that it shows.
const float CLEAR_STRENGTH = 0.5;
// How far in front of the front face a ray may stray before it counts as having left.
const float FRONT_SLACK = 0.009;
const float STRIP = 4.0;
const float STRIP_MARGIN = 0.1;
const vec3 KEY_COLOR = KEY * 5.1;
const vec3 SKY = vec3(0.36, 0.37, 0.38);

// Clip coordinates change linearly along a ray, and their w is the depth from the eye.
struct Track {
  vec3 start;
  vec3 change;
};

Track trackOf(vec3 origin, vec3 dir) {
  vec4 a = TO_CLIP * vec4(origin, 1.0), b = TO_CLIP * vec4(dir, 0.0);
  return Track(vec3(a.xy * 0.5 + 0.5 * a.w, a.w), vec3(b.xy * 0.5 + 0.5 * b.w, b.w));
}

// Where a ray is in the pane after a distance t, and its depth from the focus plane.
vec3 screenAt(Track track, float t) {
  vec3 p = track.start + track.change * t;
  return vec3(p.xy / p.z, p.z - uFocusZ);
}

vec2 project(vec3 p) {
  vec4 clip = uViewProjection * vec4(p, 1.0);
  return clip.xy / clip.w * 0.5 + 0.5;
}

float opaqueZ(vec2 uv) {
  if (!uToolPresent) return 90.0;
  float d = textureLod(uOpaqueDepth, onScreen(uv), 0.0).r * 2.0 - 1.0;
  return 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - d * (uClip.y - uClip.x)) - uFocusZ;
}

float fresnel(float cosI, float eta) {
  float g = eta * eta - 1.0 + cosI * cosI;
  if (g <= 0.0) return 1.0;
  g = sqrt(g);
  float a = (g - cosI) / (g + cosI);
  float b = (cosI * (g + cosI) - 1.0) / (cosI * (g - cosI) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

struct Hit {
  vec3 point;
  vec3 normal;
  vec3 rest;
  float distance;
  // Whether rest is known, which bubbles need.
  bool traceable;
  bool solid;
  bool table;
};

// A ray can also run behind a nearer lobe of the same jelly. It is then inside the second pair of
// faces, unless it has just gone out through the first back face.
bool betweenFaces(vec2 uv, float z, float previousZ) {
  vec2 faces = textureLod(uFaces, uv, 0.0).xy;
  if (z < faces.y) return z > faces.x - FRONT_SLACK;
  if (faces.y > previousZ - 0.002) return false;
  return z < textureLod(uNextBack, inNext(uv), 0.0).w && z > textureLod(uNextFront, inNext(uv), 0.0).w - FRONT_SLACK;
}

// Along the outline of a nearer lobe the stored depths change abruptly and a strip of texels fits
// neither side. `stride` steps over that strip along the ray, to see whether the jelly goes on.
// The margin keeps a steep back face from passing for such a strip.
bool insideJelly(vec3 at, float previousZ, vec2 stride) {
  return betweenFaces(at.xy, at.z, previousZ) || betweenFaces(at.xy + stride, at.z + STRIP_MARGIN, previousZ);
}

vec4 backFace(vec2 uv, bool deep) { return deep ? textureLod(uNextBack, inNext(uv), 0.0) : textureLod(uBackNormal, uv, 0.0); }
vec4 frontFace(vec2 uv, bool deep) { return deep ? textureLod(uNextFront, inNext(uv), 0.0) : textureLod(uFrontNormal, uv, 0.0); }

Hit traceInside(vec3 origin, vec3 dir, float reach, int steps) {
  Hit hit;
  hit.table = false;
#ifndef AIRBORNE
  if (dir.y < -0.001 && -origin.y / dir.y < reach) {
    reach = max(-origin.y / dir.y, 0.0);
    hit.table = true;
  }
#endif
  float low = 0.0, high = reach;
  Track track = trackOf(origin, dir);
  vec3 at = screenAt(track, 0.0);
  vec2 texel = 1.0 / vec2(textureSize(uBackNormal, 0));
  vec2 stride = normalize((screenAt(track, 0.1).xy - at.xy) / texel + 1e-4) * STRIP * texel;
  float lowZ = at.z;
  // The ray meets a tool where it goes from in front of the opaque depth to behind it.
  // A ray that starts behind a thin tool must not count as touching it.
  bool ahead = lowZ - opaqueZ(at.xy) < 0.005;
  bool crossed = false;
  for (int i = 1; i <= steps; i++) {
    float u = float(i) / float(steps);
    float t = reach * u * mix(0.4, 1.0, u);
    at = screenAt(track, t);
    bool inside = insideJelly(at, lowZ, stride);
    float depth = at.z - opaqueZ(at.xy);
    crossed = ahead && depth > 0.0 && depth < 0.7;
    if (!inside || crossed) { high = t; hit.table = false; break; }
    ahead = depth <= 0.0;
    low = t;
    lowZ = at.z;
  }
  if (!hit.table)
    for (int i = 0; i < 6; i++) {
      float middle = 0.5 * (low + high);
      at = screenAt(track, middle);
      if (insideJelly(at, lowZ, stride) && !(crossed && at.z > opaqueZ(at.xy))) low = middle; else high = middle;
    }
  hit.distance = high;
  hit.point = origin + dir * high;
#ifndef AIRBORNE
  hit.table = hit.table || hit.point.y < 0.02;
#endif
  at = screenAt(track, high);
  vec2 uv = at.xy;
  float z = at.z;
  hit.solid = !hit.table && crossed && abs(z - opaqueZ(uv)) < 0.06;

  vec4 back = backFace(uv, false), front = frontFace(uv, false);
  float miss = min(abs(z - back.w), abs(z - front.w + FRONT_SLACK));
  bool deep = false;
  if (miss > 0.01) {
    vec4 nextBack = backFace(uv, true), nextFront = frontFace(uv, true);
    float nextMiss = min(abs(z - nextBack.w), abs(z - nextFront.w + FRONT_SLACK));
    deep = nextMiss < miss;
    if (deep) { back = nextBack; front = nextFront; miss = nextMiss; }
  }
  bool throughBack = abs(z - back.w) <= abs(z - front.w + FRONT_SLACK);
  vec3 n = throughBack ? back.xyz : front.xyz;
  hit.rest = throughBack ? textureLod(uBackRest, uv, 0.0).xyz : textureLod(uFrontRest, uv, 0.0).xyz;
  hit.traceable = !deep;
  // Where the depth jumps the ray left through a wall seen edge-on. No texel holds its normal, so
  // blend what surrounds it, or single texels would flicker between unrelated directions.
  if (miss > 0.004 && !hit.table) {
    vec3 around = vec3(0.0);
    for (int i = 0; i < 9; i++) {
      float a = float(i) * 2.399963;
      vec2 q = uv + vec2(cos(a), sin(a)) * sqrt(float(i) + 0.5) * 3.2 * texel;
      vec4 b = backFace(q, deep), f = frontFace(q, deep);
      around += b.xyz / (0.05 + abs(b.w - z)) + f.xyz / (0.05 + abs(f.w - z));
    }
    n = mix(n, normalize(around + 1e-4), smoothstep(0.004, 0.02, miss));
  }
  float len = length(n);
  hit.normal = len > 0.2 ? n / len : dir;
  if (dot(hit.normal, dir) < 0.0) hit.normal = normalize(hit.normal - 1.02 * dot(hit.normal, dir) * dir);
  return hit;
}

// Colour carried by a ray in open air: a neighbouring piece or tool if the ray meets one on screen,
// otherwise table and room.
vec3 traceOutside(vec3 origin, vec3 dir, float blur, float roomBlur) {
  float t = 0.06;
  // Only a ray that was in front of a neighbour can hit its face. This also keeps a thin slice from
  // seeing itself, which would darken with every frame.
  Track track = trackOf(origin, dir);
  vec3 at = screenAt(track, 0.0);
  bool ahead = at.z < textureLod(uFaces, at.xy, 0.0).x + 0.02;
  for (int i = 0; i < 8; i++) {
    float height = origin.y + dir.y * t;
#ifndef AIRBORNE
    if (height < 0.0) break;
#endif
    at = screenAt(track, t);
    vec2 uv = at.xy;
    // A straight line that has left the rectangle of all jelly does not come back.
    if (!uToolPresent && (any(lessThan(uv, uJellyArea.xy)) || any(greaterThan(uv, uJellyArea.zw)))) break;
    if (any(lessThan(uv, LOW)) || any(greaterThan(uv, HIGH))) break;
    float z = at.z;
    float solid = opaqueZ(uv);
    float after = textureLod(uNextFront, inNext(uv), 0.0).w;
    float surface = min(solid, after);
    bool isTable = solid <= after && height < 0.35 && solid - z > -0.02 && z - solid < 0.02;
    float thick = 0.25 + t * 0.6;
    if (z > surface && z - surface < thick && !isTable) return textureLod(uScene, onScreen(uv), blur + t * blur).rgb;
    float beside = textureLod(uFaces, uv, 0.0).x;
    bool passed = z > beside + 0.02;
    if (ahead && passed && z - beside < thick) return min(textureLod(uPicture, inPicture(uv), 0.0).rgb, vec3(6.0));
    ahead = !passed;
    t *= 1.5;
  }
  return surroundings(origin, dir, roomBlur);
}

vec3 microNormal(vec3 n, vec3 rest, int kind, vec3 view) {
  if (kind == 0 || kind == DROP) {
    vec3 q = rest * 2.6;
    vec3 slow = vec3(noise3(q), noise3(q + 17.0), noise3(q + 41.0)) - 0.5;
    return normalize(n + slow * 0.025);
  }
  vec3 up = abs(n.y) < 0.95 ? normalize(vec3(0.0, 1.0, 0.0) - n * n.y) : vec3(1.0, 0.0, 0.0);
  vec3 side = cross(n, up);
  if (kind == 1) {
    float height = rest.y + 0.03 * noise3(rest * 2.0);
    float chatter = noise3(vec3(height * 7.0, dot(rest, vec3(0.7, 0.0, 0.7)) * 0.7, 3.0)) - 0.5;
    float fine = noise3(vec3(height * 70.0, dot(rest, vec3(0.7, 0.0, 0.7)) * 0.5, 9.0)) - 0.5;
    return normalize(n + up * (0.012 * chatter + 0.0016 * fine));
  }
  vec2 bump = vec2(0.0);
  float scale = 5.0, amount = 0.34;
  for (int i = 0; i < 4; i++) {
    vec3 q = rest * scale + float(i) * 7.3;
    float e = 0.12;
    float c = abs(noise3(q) - 0.5);
    bump += amount * vec2(abs(noise3(q + side * e) - 0.5) - c, abs(noise3(q + up * e) - 0.5) - c) / e;
    scale *= 2.3;
    amount *= 0.62;
  }
  return normalize(n - 0.8 * (side * bump.x + up * bump.y));
}

// Light that reaches a point inside, on its way to being scattered towards the eye.
vec3 lightInside(vec3 p, vec3 extinction, float phase) {
#ifdef AIRBORNE
  // Nothing knows here how deep in the jelly this is, so it is as deep everywhere.
  return KEY_COLOR * phase * 0.8 * exp(-extinction * 0.45);
#else
  vec2 uv = regionUv(p.xz + uToKey.xz / uToKey.y * -p.y);
  vec4 near = textureLod(uLightNear, uv, 0.0);
  float depth = max(near.w - p.y, 0.0) / uToKey.y;
  float entering = near.w > 0.0 ? smoothstep(-0.05, 0.6, dot(near.xyz, uToKey)) : 1.0;
  vec3 key = KEY_COLOR * phase * mix(0.25, 1.0, entering) * exp(-extinction * depth);
  // Jelly never comes near the end of the light maps, so there is no need for keyAt.
  vec3 bounce = 0.55 * KEY * textureLod(uKeyMap, regionUv(p.xz), 2.5).rgb * exp(-extinction * max(p.y, 0.0) * 1.3);
  vec3 light = key + 0.5 * bounce;
  if (uGlowing)
    for (int i = 0; i < GLOWS; i++) {
      vec3 to = uGlowAt[i] - p;
      light += 0.35 * uGlow[i] / (dot(to, to) + 0.15);
    }
  return light;
#endif
}

struct Medium {
  vec3 absorb;
  vec3 scatter;
  float anisotropy;
};

float phaseHg(float c, float g) {
  float d = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (4.0 * PI * d * sqrt(d));
}

vec3 scatterAlong(vec3 origin, vec3 dir, float len, Medium m, int steps, float jitter) {
  vec3 total = m.absorb + m.scatter;
  vec3 softened = m.absorb + 0.16 * m.scatter;
  float phase = mix(phaseHg(dot(dir, uToKey), m.anisotropy), 1.0 / (4.0 * PI), 0.35);
  // A ray that has only met the air in a pocket has a medium of nothing.
  vec3 albedo = m.scatter / max(total, 1e-5);
  vec3 rescattered = 1.0 + 0.5 * albedo * albedo;
  vec3 sum = vec3(0.0);
  float previous = 0.0;
  for (int i = 0; i < steps; i++) {
    float u = float(i + 1) / float(steps);
    float next = len * u * mix(u, 1.0, 0.35);
    float t = mix(previous, next, jitter);
    vec3 p = origin + dir * t;
    vec3 sky = SKY * exp(-softened * min(t, len - t) * 1.2);
    vec3 source = m.scatter * rescattered * (lightInside(p, softened, phase) + sky);
    sum += source * exp(-total * t) * (next - previous);
    previous = next;
  }
  return sum;
}

// Whether a ray through jelly has ended where the jelly at rest could be, or on something else that shares its texels.
bool belongs(vec3 from, vec3 to, float len) {
  float gone = distance(from, to);
  return gone < 2.6 * len + 0.15 && gone > 0.35 * len - 0.05;
}

float overlap(float a, float b, float from, float to) { return max(min(b, to) - max(a, from), 0.0); }

// The same as scatterAlong for jelly of several colours, or with liquid inside. Every step takes the exact mean of what
// it goes through, so no band or drop of liquid falls between two steps. `depth` gets the sums along the whole path.
vec3 scatterThrough(vec3 origin, vec3 dir, float len, vec3 a, vec3 b, int flavour, int liquid, Pocket pocket, float strength, int steps, float jitter, out Dye depth) {
  int pattern = uPattern[flavour];
  float phase = mix(phaseHg(dot(dir, uToKey), uTexture[flavour].z), 1.0 / (4.0 * PI), 0.35);
  Dye jelly = Dye(uAbsorb[flavour], uScatter[flavour]);
  vec3 sum = vec3(0.0);
  float previous = 0.0, before = pattern < 0 ? 0.0 : roundsAt(pattern, a);
  depth = Dye(vec3(0.0), vec3(0.0));
  for (int i = 0; i < steps; i++) {
    float u = float(i + 1) / float(steps);
    float next = len * u * mix(u, 1.0, 0.35), span = max(next - previous, 1e-5);
    if (pattern >= 0) {
      float here = roundsAt(pattern, mix(a, b, next / max(len, 1e-5)));
      jelly = between(pattern, before, here);
      if (isFruit(pattern)) jelly = dress(pattern, jelly, mix(a, b, previous / max(len, 1e-5)), mix(a, b, next / max(len, 1e-5)));
      before = here;
    }
    Dye m = Dye(jelly.absorb * strength, jelly.scatter);
    if (pocket.met) {
      float all = overlap(previous, next, pocket.enter, pocket.leave) / span, middle = overlap(previous, next, pocket.first, pocket.second) / span;
      float solid = 1.0 - all, wet = pocket.over > 0.0 ? middle : all - middle;
      m = Dye(m.absorb * solid + uAbsorb[liquid] * wet, m.scatter * solid + uScatter[liquid] * wet);
    }
    vec3 total = m.absorb + m.scatter, softened = m.absorb + 0.16 * m.scatter, albedo = m.scatter / (total + 1e-4);
    float into = mix(0.0, span, jitter), t = previous + into;
    vec3 sky = SKY * exp(-softened * min(t, len - t) * 1.2);
    vec3 source = m.scatter * (1.0 + 0.5 * albedo * albedo) * (lightInside(origin + dir * t, softened, phase) + sky);
    sum += source * exp(-(depth.absorb + depth.scatter + total * into)) * span;
    depth.absorb += m.absorb * span;
    depth.scatter += m.scatter * span;
    previous = next;
  }
  return sum;
}

// The first seed on a ray through a fruit. There is at most one in each cell of a grid, and it points away from the
// middle. xyz: its normal at rest, w: how far along the ray, or -1. `cover` softens its outline.
vec4 seedOn(int pattern, vec3 from, vec3 to, float pixel, out float cover) {
  vec4 grain = GRAIN(pattern), size = SEEDS(pattern);
  cover = 0.0;
  float cellSize = grain.z, len = distance(from, to) / cellSize;
  if (grain.w <= 0.0 || len < 1e-3) return vec4(-1.0);
  vec3 a = from / cellSize, d = (to - from) / cellSize / len, cell = floor(a), stepDir = sign(d);
  vec3 inv = 1.0 / max(abs(d), 1e-4), side = (stepDir * (cell - a) + stepDir * 0.5 + 0.5) * inv;
  vec3 radii = vec3(size.x, size.y * 0.7, size.y) / cellSize;
  for (int i = 0; i < 18; i++) {
    if (hash13(cell * 1.3 + 5.0) < grain.w) {
      vec3 middle = cell + radii.x + (1.0 - 2.0 * radii.x) * hash33(cell + 29.0);
      float out2 = length(middle.xz);
      if (out2 * cellSize > size.z && out2 * cellSize < size.w) {
        vec2 away = middle.xz / out2;
        vec3 o = a - middle;
        o = vec3(dot(o.xz, away), o.y, dot(o.xz, vec2(-away.y, away.x)));
        vec3 v = vec3(dot(d.xz, away), d.y, dot(d.xz, vec2(-away.y, away.x)));
        // Thinner towards the middle of the fruit, like a drop.
        vec3 r = radii * vec3(1.0, vec2(0.8 + 0.35 * clamp(o.x / radii.x, -1.0, 1.0)));
        o /= r;
        v /= r;
        float vv = dot(v, v), along = -dot(o, v) / vv, miss = length(o + v * along);
        float soft = clamp(pixel / (cellSize * r.y), 0.04, 0.6), halved = sqrt(max(1.0 - miss * miss, 0.0) / vv);
        if (miss < 1.0 + soft && along + halved > 0.0 && along - halved < len) {
          float t = max(along - halved, 0.0);
          vec3 n = normalize((o + v * t) / r);
          cover = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, miss);
          return vec4(n.x * away.x - n.z * away.y, n.y, n.x * away.y + n.z * away.x, t / len);
        }
      }
    }
    vec3 mask = step(side.xyz, min(side.yzx, side.zxy));
    if (dot(mask, side) > len) break;
    side += mask * inv;
    cell += mask * stepDir;
  }
  return vec4(-1.0);
}

// What the wall of the pocket and the surface of the liquid mirror. Over the liquid there is air, which mirrors as
// strongly as a bubble does.
vec3 withPocket(vec3 inner, vec3 origin, vec3 dir, vec3 a, vec3 b, float len, Pocket pocket, int core, vec3 extinction, vec3 scattered) {
  float crossing = pocket.first;
  vec3 at = origin + dir * pocket.enter, wall = coreNormal(core, mix(a, b, pocket.enter / len));
  float facing = max(-dot(dir, wall), 0.0), airy = smoothstep(-0.006, 0.006, pocket.over);
  float mirrors = mix(fresnel(facing, 1.12), fresnel(facing, 1.0 / IOR), airy) * smoothstep(0.0, 0.08, pocket.leave - pocket.enter) * step(1e-3, pocket.enter);
  vec3 veil = exp(-extinction * pocket.enter);
  // The jelly in front of it still glows.
  vec3 glow = scattered * (1.0 - veil);
  vec3 seen = min(surroundings(at, reflect(dir, wall), 1.5), vec3(3.0));
  inner = mix(inner, seen * veil + glow, 0.8 * mirrors);
  if (crossing > pocket.enter && crossing < pocket.leave - 1e-3) {
    vec3 level = airNormal(core, mix(a, b, crossing / len));
    float down = -dot(dir, level), shine = fresnel(abs(down), down > 0.0 ? 1.33 : 1.0 / 1.33);
    vec3 above = min(surroundings(origin + dir * crossing, reflect(dir, level), 1.0), vec3(3.0));
    if (pocket.over < 0.0 && pocket.second < pocket.leave) {
      // The light in a bubble has come through the liquid around it, and that glows as well.
      int liquid = LIQUID(core);
      vec3 thick = exp(-(uAbsorb[liquid] + 0.6 * uScatter[liquid]) * (crossing - pocket.enter + 0.2));
      above = above * thick + 0.8 * uScatter[liquid] / (uAbsorb[liquid] + uScatter[liquid]) * (1.0 - thick);
      // Its far side mirrors a little too, against the light.
      vec3 behind = -airNormal(core, mix(a, b, pocket.second / len));
      inner += veil * thick * fresnel(max(-dot(dir, behind), 0.0), 1.33) * min(surroundings(origin + dir * pocket.second, reflect(dir, behind), 1.0), vec3(4.0));
    }
    inner = mix(inner, above * veil + glow, 0.85 * shine);
  }
  // The liquid climbs a little where it meets the wall.
  float rim = pocket.enter < 1e-3 ? 0.0 : 1.0 - smoothstep(0.004, 0.016, abs(pocket.over) / length(LEVEL(core).xyz));
  return inner + 0.22 * rim * veil * (SKY + 0.4 * inner);
}

// Air bubbles live in a grid in rest space, so they stay put in the material while it wobbles.
vec4 bubbles(vec3 from, vec3 to, float density, vec3 toLight, float pixel) {
  const float CELL = 0.19;
  vec3 a = from / CELL;
  vec3 b = to / CELL;
  vec3 d = b - a;
  float len = length(d);
  if (len < 1e-3 || density <= 0.0) return vec4(0.0);
  d /= len;
  vec3 cell = floor(a);
  vec3 stepDir = sign(d);
  vec3 inv = 1.0 / max(abs(d), 1e-4);
  vec3 side = (stepDir * (cell - a) + stepDir * 0.5 + 0.5) * inv;
  float t = 0.0;
  for (int i = 0; i < 26; i++) {
    if (hash13(cell * 1.7 + 11.0) < density) {
      vec3 h = hash33(cell + 71.0);
      float size = mix(0.022, 0.085, h.x * h.x * h.x);
      vec3 centre = cell + 0.15 + 0.7 * hash33(cell + 13.0);
      float along = dot(centre - a, d);
      vec3 closest = a + d * along - centre;
      float r = length(closest) / size;
      float soft = clamp(pixel / (CELL * size), 0.05, 1.0);
      if (along > size && along < len - size && r < 1.0 + soft) {
        float cover = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, r);
        float rim = smoothstep(0.55, 0.9, r);
        vec3 n = normalize(closest / size - d * sqrt(max(1.0 - r * r, 0.0)));
        float glint = smoothstep(0.86, 0.97, dot(n, toLight));
        float back = smoothstep(0.4, 1.0, dot(n, -toLight)) * rim;
        return vec4(0.10 + 0.5 * back + 2.6 * glint, cover * mix(0.22, 0.75, rim) + cover * glint * 0.6, along * CELL, 1.0);
      }
    }
    vec3 mask = step(side.xyz, min(side.yzx, side.zxy));
    t = dot(mask, side);
    if (t > len) break;
    side += mask * inv;
    cell += mask * stepDir;
  }
  return vec4(0.0);
}

void main() {
#ifdef PANE
  ivec2 place = ivec2(gl_FragCoord.xy) + uTargetCorner, texel = place - uCorner;
  bool outside = any(lessThan(texel, ivec2(0))) || any(greaterThanEqual(texel, textureSize(uFrontNormal, 0)));
  vec4 front = outside ? vec4(100.0) : texelFetch(uFrontNormal, texel, 0);
  float height = uScreen.y;
#else
  ivec2 place = ivec2(gl_FragCoord.xy), texel = place;
  vec4 front = texelFetch(uFrontNormal, texel, 0);
  float height = float(textureSize(uFrontNormal, 0).y);
#endif
  float turn = 2.0 * max(length(dFdx(front.xyz)), length(dFdy(front.xyz)));
  if (front.w > 50.0) {
    outColor = vec4(textureLod(uScene, vUv, 0.0).rgb, 1.0);
    return;
  }
  vec4 frontRest = texelFetch(uFrontRest, texel, 0);

  int code = codeOf(frontRest.w), kind = KIND(code), flavour = MEDIUM(code);
  if (uLiquidLater && kind == DROP && flavour >= FIRST_LIQUID) {
    outColor = vec4(textureLod(uScene, onScreen(vUv), 0.0).rgb, 1.0);
    return;
  }
  int core = CORE(code); // -1 where the jelly has no pocket
  bool varied = uPattern[flavour] >= 0;
  Medium medium = Medium(uAbsorb[flavour], uScatter[flavour], uTexture[flavour].z);
  float strength = kind == DROP ? uTexture[flavour].w : frontRest.w < 0.0 ? CLEAR_STRENGTH : 1.0;
  medium.absorb *= strength;
  float haze = uTexture[flavour].x;

  vec3 ray = uForward + uRayX * (vUv.x * 2.0 - 1.0) + uRayY * (vUv.y * 2.0 - 1.0);
  vec3 point = uEye + ray * (front.w + uFocusZ);
  float eyeDistance = length(ray) * (front.w + uFocusZ);
  vec3 view = normalize(ray);
  if (core >= 0 && kind != 0) {
    Opening opening = lookInto(core, frontRest.xyz, TO_REST(core) * view, (texelFetch(uBackNormal, texel, 0).w - front.w) * length(ray));
    if (opening.through) {
      outColor = vec4(textureLod(uScene, onScreen(vUv), 0.0).rgb, 1.0);
      return;
    }
    if (opening.met) {
      // The cut is open here, so what shows is the wall of the pocket behind it, or the liquid in it.
      kind = 0;
      front = vec4(opening.normal, front.w + opening.way / length(ray));
      frontRest.xyz = opening.rest;
      point += view * opening.way;
      eyeDistance += opening.way;
    }
  }
  vec3 smoothNormal = normalize(front.xyz);
  if (dot(smoothNormal, view) > -0.03) smoothNormal = normalize(smoothNormal - (dot(smoothNormal, view) + 0.03) * view);
  vec3 normal = microNormal(smoothNormal, frontRest.xyz, kind, view);
  if (dot(normal, view) > -0.06) normal = normalize(normal - (dot(normal, view) + 0.06) * view);

  float cosView = -dot(normal, view);
  float reflectance = fresnel(cosView, IOR);

  vec3 mirrored = reflect(view, normal);
  float gloss = kind == 2 ? 1.2 : kind == 1 ? 0.0 : 0.6;
  gloss = max(gloss, log2(max(turn, 1e-5) * 650.0));
  vec3 reflection = reflectance > 0.045
    ? traceOutside(point + smoothNormal * 0.01, mirrored, 0.0, gloss)
    : surroundings(point, mirrored, gloss);

  // A pale room would lay a milky veil over the colour, so only bright things and grazing views
  // mirror at full strength.
  reflection *= mix(0.42, 1.0, max(smoothstep(1.2, 4.0, luminance(reflection)), smoothstep(0.1, 0.5, reflectance)));

  // Flat cut and torn faces would show the window as a white sheet, so there it only adds a sheen.
  if (kind == 1 || kind == 2) reflection *= min(1.0, 0.07 / (reflectance * luminance(reflection) + 1e-3));

  if (kind == 2) {
    // Crumbled facets that catch the window.
    vec3 grain = frontRest.xyz * 42.0 + 0.8 * noise3(frontRest.xyz * 23.0);
    vec3 facet = hash33(floor(grain));
    vec3 tilted = normalize(normal + (facet - 0.5) * 1.7);
    float shape = 1.0 - smoothstep(0.5, 1.0, length((fract(grain) - 0.3 - 0.4 * facet.yzx) * (2.0 + 5.0 * facet.zxy)));
    reflection += shape * max(textureLod(uEnvironment, reflect(view, tilted), 1.0).rgb - 4.0, 0.0) * 1.5;
  }

  vec3 inward = refract(view, normal, 1.0 / IOR);
  float straight = max(texelFetch(uBackNormal, texel, 0).w - front.w, 0.0);
  float reach = min(straight * 1.8 + 0.8, 3.6);
  Hit hit = traceInside(point - smoothNormal * 0.004, inward, reach, 10);

  float jitter = 0.35 + 0.3 * interleavedNoise(vec2(place) + 0.5);
  vec3 extinction = medium.absorb + medium.scatter * 0.6;
  // Thin jelly still reads as coloured, so the first bit of path counts for more.
  float skin = 0.45 * (1.0 - exp(-22.0 * hit.distance));
  vec3 scattered, through;
  Pocket pocket = Pocket(false, 0.0, 0.0, 0.0, 0.0, 0.0);
  vec3 endRest = hit.rest;
  if ((varied || core >= 0) && (!hit.traceable || !belongs(frontRest.xyz, endRest, hit.distance)))
    endRest = frontRest.xyz + (core >= 0 ? TO_REST(core) * inward : inward) * hit.distance;
  if (core >= 0) pocket = meetCore(core, frontRest.xyz, endRest, hit.distance);
  varied = varied || pocket.met;
  if (varied) {
    int liquid = core >= 0 ? LIQUID(core) : 0;
    Dye depth, outside = dyeAt(flavour, frontRest.xyz, 0.02);
    scattered = scatterThrough(point, inward, hit.distance, frontRest.xyz, endRest, flavour, liquid, pocket, strength, 7, jitter, depth);
    through = exp(-(depth.absorb + 0.6 * depth.scatter) - (outside.absorb * strength + 0.6 * outside.scatter) * skin);
    float len = max(hit.distance, 1e-3);
    medium.absorb = depth.absorb / len;
    medium.scatter = depth.scatter / len;
    extinction = pocket.met ? outside.absorb + 0.6 * outside.scatter : medium.absorb + 0.6 * medium.scatter;
  } else {
    scattered = scatterAlong(point, inward, hit.distance, medium, 5, jitter);
    through = exp(-extinction * (hit.distance + skin));
  }
  float blur = haze * (0.6 + 1.6 * hit.distance);

  vec3 beyond;
  if (hit.solid) {
    beyond = textureLod(uScene, project(hit.point), blur).rgb;
  } else if (hit.table) {
    beyond = tableDiffuse(hit.point.xz, blur, blur * 0.5) * 0.97;
  } else {
    vec3 exitNormal = hit.normal;
    float cosExit = max(dot(inward, exitNormal), 0.0);
    float inner = fresnel(cosExit, 1.0 / IOR);
    vec3 leaving = refract(inward, -exitNormal, IOR);
    if (pocket.met && pocket.leave > hit.distance - 0.01 && !wetAtLast(pocket) && coreAt(core, endRest) < -0.01) {
      // It comes out of the open side of a pocket, where there is no surface.
      inner = 0.0;
      leaving = inward;
    }
    beyond = vec3(0.0);
    if (inner < 0.995) beyond = (1.0 - inner) * min(traceOutside(hit.point, leaving, blur, blur * 1.5 + 0.5), vec3(1.4));
    if (inner > 0.04) {
      vec3 bounced = reflect(inward, exitNormal);
      Hit second = traceInside(hit.point - exitNormal * 0.01, bounced, 2.4, 6);
      vec3 far;
      if (second.solid) far = textureLod(uScene, project(second.point), blur + 1.0).rgb;
      else if (second.table) far = tableDiffuse(second.point.xz, blur + 1.0, blur);
      else {
        vec3 out2 = refract(bounced, -second.normal, IOR);
        if (out2 == vec3(0.0)) out2 = bounced;
        far = min(surroundings(second.point, out2, blur * 1.5 + 1.5), vec3(2.5));
      }
      if (uPattern[flavour] >= 0) {
        bool known = second.traceable && belongs(endRest, second.rest, second.distance);
        int pattern = uPattern[flavour];
        float from = roundsAt(pattern, endRest);
        Dye dye = between(pattern, from, known ? roundsAt(pattern, second.rest) : from + 0.1);
        medium.absorb = dye.absorb;
        medium.scatter = dye.scatter;
      }
      vec3 lost = exp(-(varied ? medium.absorb + 0.6 * medium.scatter : extinction) * second.distance);
      beyond += inner * (far * lost + scatterAlong(hit.point, bounced, second.distance, medium, 2, jitter));
    }
  }

  vec3 inner = beyond * through + scattered;
  if (uPattern[flavour] >= 0 && isFruit(uPattern[flavour]) && kind != DROP) {
    int pattern = uPattern[flavour];
    float cover, size = 2.0 * length(uRayY) * eyeDistance / height;
    vec4 seed = seedOn(pattern, frontRest.xyz, endRest, size * distance(frontRest.xyz, endRest) / max(hit.distance, 1e-3), cover);
    if (seed.w >= 0.0) {
      float deep = seed.w * hit.distance;
      Dye flesh = dyeAt(flavour, frontRest.xyz, 0.03);
      vec3 total = flesh.absorb + flesh.scatter, veil = exp(-total * deep);
      vec3 lit = lightInside(point + inward * deep, 0.4 * flesh.absorb + 0.1 * flesh.scatter, 0.3) + SKY;
      float glint = pow(max(dot(seed.xyz, normalize(uToKey - view)), 0.0), 40.0);
      // The flesh in front of it still scatters what light it did, less what came from behind the seed.
      inner = mix(inner, SEED_COLOR(pattern) * lit * veil + 0.5 * glint * veil + scattered * (1.0 - veil), cover);
    }
  }
  if (pocket.met) inner = withPocket(inner, point, inward, frontRest.xyz, endRest, hit.distance, pocket, core, extinction, scattered);

  float pixel = 2.0 * length(uRayY) * eyeDistance / height;
  vec4 bubble = bubbles(frontRest.xyz, hit.rest, kind == DROP || !hit.traceable ? 0.0 : uTexture[flavour].y, normalize(uToKey - view * 0.4), pixel);
  if (pocket.met && bubble.z > pocket.enter && bubble.z < pocket.leave) bubble.w = 0.0;
  if (bubble.w > 0.0) {
    vec3 veil = exp(-extinction * bubble.z);
    vec3 lit = lightInside(point + inward * bubble.z, extinction, 0.16) + SKY;
    inner = mix(inner, bubble.x * lit * veil + inner * 0.55, bubble.y);
  }

  outColor = vec4(max(inner * (1.0 - reflectance) + reflection * reflectance, 0.0), 1.0);
}
