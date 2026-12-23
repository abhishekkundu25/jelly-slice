// Shades one layer of jelly over everything behind it. A ray goes in through the front face, is bent, finds the back face
// in a few steps and goes out into the lights around. That is much less than what a jelly on a table needs, where rays meet
// the stone, the tools and other pieces.
//
// Direct3D still takes long to compile all of it. So the first pictures are drawn with PLAIN, which leaves out what is not
// missed at once: seeds, bubbles, and the shine and the waves of liquid in a pocket.
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uFrontNormal;
uniform sampler2D uFrontRest;
uniform sampler2D uBackNormal;
uniform sampler2D uBackRest;
uniform sampler2D uScene; // the sky and the jelly behind this one, whose alpha tells where that is
uniform sampler2D uAura; // the last picture, far out of focus: what jellies throw on each other
uniform mat4 uViewProjection;
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec3 uRayX;
uniform vec3 uRayY;
uniform float uFocusZ;
uniform float uClock;
uniform float uCalm;
uniform float uPulse; // of the hazards, 0 to 1
uniform bool uFine; // whether there is time for what is small
uniform vec4 uTexture[MEDIA]; // haze, bubbles, anisotropy, how much stronger drops are coloured

const float IOR = 1.36;
const float LIQUID_IOR = 1.45;
const int DROP = 3;
// Jelly is small here, so it is dyed more than on a table, and less around a liquid, so that this shows.
const float STRENGTH = 1.5, CLEAR_STRENGTH = 1.05;
const float NOTHING = 50.0;
const vec3 MILK = vec3(0.80, 0.755, 0.745);

float fresnel(float cosI, float eta) {
  float g = eta * eta - 1.0 + cosI * cosI;
  if (g <= 0.0) return 1.0;
  g = sqrt(g);
  float a = (g - cosI) / (g + cosI), b = (cosI * (g + cosI) - 1.0) / (cosI * (g - cosI) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

vec2 project(vec3 p) {
  vec4 clip = uViewProjection * vec4(p, 1.0);
  return clip.xy / clip.w * 0.5 + 0.5;
}

struct Hit {
  vec3 point;
  vec3 normal;
  vec3 rest;
  float way;
  bool known; // whether there is a back face where the ray ended
};

// Goes along a ray to the back face by comparing depths where it seems to end, which then says better where that is.
Hit traceInside(vec3 origin, vec3 dir, float straight, float reach) {
  vec4 a = uViewProjection * vec4(origin, 1.0), b = uViewProjection * vec4(dir, 0.0);
  float low = 0.0, high = reach, t = min(straight, reach);
  vec4 back = vec4(dir, 0.0);
  vec2 uv = vec2(0.0);
  bool known = false;
  int steps = uFine ? 5 : 3;
  for (int i = 0; i < steps; i++) {
    vec4 at = a + b * t;
    uv = at.xy / at.w * 0.5 + 0.5;
    vec4 found = textureLod(uBackNormal, uv, 0.0);
    if (found.w < -NOTHING) {
      high = t;
      t = 0.5 * (low + high);
      continue;
    }
    known = true;
    back = found;
    float gap = found.w + uFocusZ - at.w;
    if (abs(gap) < 0.002) break;
    if (gap > 0.0) low = t; else high = t;
    float next = t + gap / max(b.w, 0.3);
    t = next > low && next < high ? next : 0.5 * (low + high);
  }
  Hit hit;
  hit.way = max(t, 1e-3);
  hit.point = origin + dir * hit.way;
  hit.known = known;
  hit.rest = textureLod(uBackRest, uv, 0.0).xyz;
  float len = length(back.xyz);
  hit.normal = len > 0.2 ? back.xyz / len : dir;
  if (dot(hit.normal, dir) < 0.02) hit.normal = normalize(hit.normal + (0.02 - dot(hit.normal, dir)) * dir);
  return hit;
}

struct Medium {
  vec3 absorb;
  vec3 scatter;
};

// How the light reaches the inside at this pixel. It comes from behind and above, so the way to it is short on that side
// and on the far side of the ray, and long where the surface looks down.
struct Lit {
  float key;
  float deep;
  vec3 sky;
  vec3 lamps;
};

float phaseHg(float c, float g) {
  float d = 1.0 + g * g - 2.0 * g * c;
  return (1.0 - g * g) / (4.0 * PI * d * sqrt(d));
}

Lit litAt(vec3 normal, vec3 point, vec3 dir, float len, float anisotropy, float milk, vec3 aura) {
  float facing = dot(normal, uToKey);
  Lit lit;
  float phase = mix(phaseHg(dot(dir, uToKey), anisotropy), 1.0 / (4.0 * PI), 0.35);
  lit.key = phase * mix(0.16, 1.0, smoothstep(-0.9, 0.8, facing)) * (1.0 + 0.5 * milk);
  lit.deep = min(len, 1.3) * mix(0.95, 0.12, smoothstep(-0.8, 0.75, facing));
  // Milk is only as dull as its shade is grey, so its shade is rose, and it catches more light than its depth lets in.
  lit.sky = mix(vec3(0.075, 0.035, 0.17), vec3(0.20, 0.23, 0.36), smoothstep(-0.9, 0.8, normal.y));
  lit.sky = mix(lit.sky, 1.5 * luminance(lit.sky) * vec3(1.1, 1.0, 0.98) + mix(vec3(0.26, 0.11, 0.17), vec3(0.34, 0.31, 0.30), smoothstep(-0.7, 0.6, normal.y)), milk) + mix(0.6, 0.2, milk) * aura;
  lit.lamps = lampsAt(point + dir * 0.4 * len);
  return lit;
}

// Light that is scattered towards the eye at `t` along a ray of the length `len`, for each unit of scattering.
vec3 sourceAt(Lit lit, vec3 softened, vec3 albedo, float t, float len) {
  vec3 light = KEY * lit.key * exp(-softened * lit.deep * (1.0 - 0.65 * t / len)) + (lit.sky + lit.lamps) * exp(-softened * min(t, len - t));
  return light * (1.0 + 0.2 * albedo * albedo);
}

vec3 scatterAlong(float len, Medium m, Lit lit, int steps, float jitter) {
  vec3 total = m.absorb + m.scatter, softened = m.absorb + 0.16 * m.scatter, albedo = m.scatter / max(total, 1e-5), sum = vec3(0.0);
  float previous = 0.0;
  for (int i = 0; i < steps; i++) {
    float u = float(i + 1) / float(steps), next = len * u * mix(u, 1.0, 0.35), t = mix(previous, next, jitter);
    sum += m.scatter * sourceAt(lit, softened, albedo, t, len) * exp(-total * t) * (next - previous);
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

// The same for jelly of several colours, or with liquid inside. Every step takes the exact mean of what it goes through, so
// no band or drop of liquid falls between two steps. `depth` gets the sums along the whole way.
vec3 scatterThrough(float len, vec3 a, vec3 b, int flavour, int liquid, Pocket pocket, float strength, Lit lit, int steps, float jitter, out Dye depth) {
  int pattern = uPattern[flavour];
  Dye jelly = Dye(uAbsorb[flavour], uScatter[flavour]);
  vec3 sum = vec3(0.0);
  float previous = 0.0, before = pattern < 0 ? 0.0 : roundsAt(pattern, a);
  depth = Dye(vec3(0.0), vec3(0.0));
  for (int i = 0; i < steps; i++) {
    float u = float(i + 1) / float(steps), next = len * u * mix(u, 1.0, 0.35), span = max(next - previous, 1e-5);
    if (pattern >= 0) {
      vec3 there = mix(a, b, next / len);
      float here = roundsAt(pattern, there);
      jelly = between(pattern, before, here);
      if (isFruit(pattern)) jelly = dress(pattern, jelly, mix(a, b, previous / len), there);
      before = here;
    }
    Dye m = Dye(jelly.absorb * strength, jelly.scatter);
    if (pocket.met) {
      float all = overlap(previous, next, pocket.enter, pocket.leave) / span, middle = overlap(previous, next, pocket.first, pocket.second) / span;
      float solid = 1.0 - all, wet = pocket.over > 0.0 ? middle : all - middle;
      m = Dye(m.absorb * solid + uAbsorb[liquid] * wet, m.scatter * solid + uScatter[liquid] * wet);
    }
    vec3 total = m.absorb + m.scatter, softened = m.absorb + 0.16 * m.scatter, albedo = m.scatter / (total + 1e-4);
    float into = span * jitter;
    sum += m.scatter * sourceAt(lit, softened, albedo, previous + into, len) * exp(-(depth.absorb + depth.scatter + total * into)) * span;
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
  // The flesh hides what lies deeper.
  for (int i = 0; i < (uFine ? 7 : 4); i++) {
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
vec3 withPocket(vec3 inner, vec3 dir, vec3 a, vec3 b, float len, Pocket pocket, int core, vec3 extinction, vec3 scattered) {
  vec3 wall = coreNormal(mix(a, b, pocket.enter / len));
  float facing = max(-dot(dir, wall), 0.0), airy = smoothstep(-0.006, 0.006, pocket.over);
  float mirrors = mix(fresnel(facing, 1.12), fresnel(facing, 1.0 / IOR), airy) * smoothstep(0.0, 0.08, pocket.leave - pocket.enter) * step(1e-3, pocket.enter);
  vec3 veil = exp(-extinction * pocket.enter);
  // The jelly in front of it still glows.
  vec3 glow = scattered * (1.0 - veil);
  inner = mix(inner, min(mirrored(reflect(dir, wall), 1.5), vec3(3.0)) * veil + glow, 0.8 * mirrors);
  float crossing = pocket.first;
  if (crossing > pocket.enter && crossing < pocket.leave - 1e-3) {
    vec3 level = airNormal(mix(a, b, crossing / len));
    float down = -dot(dir, level), shine = fresnel(abs(down), down > 0.0 ? 1.33 : 1.0 / 1.33);
    vec3 above = min(mirrored(reflect(dir, level), 1.0), vec3(3.0));
    if (pocket.over < 0.0 && pocket.second < pocket.leave) {
      // The light in a bubble has come through the liquid around it, and that glows as well.
      int liquid = LIQUID(core);
      vec3 thick = exp(-(uAbsorb[liquid] + 0.6 * uScatter[liquid]) * (crossing - pocket.enter + 0.2));
      above = above * thick + 0.8 * uScatter[liquid] / (uAbsorb[liquid] + uScatter[liquid]) * (1.0 - thick);
    }
    inner = mix(inner, above * veil + glow, 0.85 * shine);
  }
  // The liquid climbs a little where it meets the wall.
  float rim = pocket.enter < 1e-3 ? 0.0 : 1.0 - smoothstep(0.004, 0.016, abs(pocket.over) / length(airLevel.xyz));
  return inner + 0.22 * rim * veil * (0.4 + 0.4 * inner);
}

// Air bubbles live in a grid in rest space, so they stay put in the material while it wobbles.
vec4 bubbles(vec3 from, vec3 to, float density, vec3 toLight, float pixel) {
  const float CELL = 0.19;
  vec3 a = from / CELL, d = to / CELL - a;
  float len = length(d);
  if (len < 1e-3 || density <= 0.0) return vec4(0.0);
  d /= len;
  vec3 cell = floor(a), stepDir = sign(d), inv = 1.0 / max(abs(d), 1e-4), side = (stepDir * (cell - a) + stepDir * 0.5 + 0.5) * inv;
  for (int i = 0; i < 16; i++) {
    if (hash13(cell * 1.7 + 11.0) < density) {
      vec3 h = hash33(cell + 71.0), centre = cell + 0.15 + 0.7 * hash33(cell + 13.0);
      float size = mix(0.030, 0.105, h.x * h.x * h.x), along = dot(centre - a, d);
      vec3 closest = a + d * along - centre;
      float r = length(closest) / size, soft = clamp(pixel / (CELL * size), 0.05, 1.0);
      if (along > size && along < len - size && r < 1.0 + soft) {
        float cover = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, r), rim = smoothstep(0.55, 0.9, r);
        vec3 n = normalize(closest / size - d * sqrt(max(1.0 - r * r, 0.0)));
        float glint = smoothstep(0.86, 0.97, dot(n, toLight)), back = smoothstep(0.4, 1.0, dot(n, -toLight)) * rim;
        return vec4(0.10 + 0.5 * back + 2.6 * glint, cover * mix(0.22, 0.75, rim) + cover * glint * 0.6, along * CELL, 1.0);
      }
    }
    vec3 mask = step(side.xyz, min(side.yzx, side.zxy));
    if (dot(mask, side) > len) break;
    side += mask * inv;
    cell += mask * stepDir;
  }
  return vec4(0.0);
}

// What is seen through something: the sky and other jelly there, and the light behind it all.
vec3 behindIt(vec3 at, vec3 dir, float blur) {
  vec4 scene = textureLod(uScene, clamp(project(at + dir * 0.7), 0.002, 0.998), 0.0);
  return mix(scene.rgb + mirrored(dir, blur * 1.4 + 1.0), scene.rgb, scene.a);
}

// How much is left in it, see sky.ts.
float lifeAt(ivec2 texel) { return clamp(2.0 * length(texelFetch(uFrontNormal, texel, 0).xyz) - 1.0, 0.0, 1.0); }

// Loose liquid: glossy, clear and full of light.
vec3 liquidSeen(vec3 point, vec3 view, vec3 normal, vec3 back, float thick, int medium, float gloss, vec3 aura) {
  vec3 dye = uAbsorb[medium], cloud = 0.9 * exp(-0.9 * dye), all = dye + cloud;
  // A thin thread of honey is not water.
  float way = 0.8 * thick + 0.6 * (1.0 - exp(-14.0 * thick));
  vec3 inward = refract(view, normal, 1.0 / LIQUID_IOR), leaving = refract(inward, -back, LIQUID_IOR);
  if (leaving == vec3(0.0)) leaving = inward;
  vec3 through = exp(-(dye + 0.3 * cloud) * way);
  float facing = dot(normal, uToKey);
  vec3 light = KEY * 0.16 * mix(0.35, 1.0, smoothstep(-0.9, 0.7, facing)) + vec3(0.10, 0.11, 0.18) + 0.6 * aura + lampsAt(point);
  vec3 body = behindIt(point, leaving, 0.5) * through + cloud / all * (1.0 - exp(-all * way)) * light;
  float shine = fresnel(max(-dot(view, normal), 0.0), LIQUID_IOR);
  return mix(body, min(mirrored(reflect(view, normal), gloss), vec3(16.0)), shine);
}

// The hazard is all that jelly is not: matt, dark, and hot at its tips.
vec3 burrSeen(vec3 view, vec3 normal, float tip, bool isAwake) {
  float rim = pow(1.0 - max(-dot(view, normal), 0.0), 2.5);
  vec3 stone = vec3(0.010, 0.008, 0.014) * (0.5 + 2.0 * max(dot(normal, uToKey), 0.0));
  // Before it counts it is only a dark thing with thorns, and its tips are cold.
  if (!isAwake) return 1.6 * stone + rim * vec3(0.075, 0.085, 0.16) + vec3(0.05, 0.06, 0.11) * smoothstep(0.5, 1.0, tip);
  float hot = smoothstep(0.40, 1.0, tip), beat = exp(-3.0 * uPulse);
  return stone + rim * vec3(0.10, 0.030, 0.045) + mix(vec3(1.5, 0.09, 0.015), vec3(4.2, 1.7, 0.5), hot * hot) * hot * mix(0.7, 2.2, beat);
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec4 front = texelFetch(uFrontNormal, texel, 0);
  float turn = 2.0 * max(length(dFdx(front.xyz)), length(dFdy(front.xyz)));
  if (front.w > NOTHING) {
#ifdef BEHIND
    discard;
#else
    outColor = developed(textureLod(uScene, vUv, 0.0).rgb);
    return;
#endif
  }
  vec4 frontRest = texelFetch(uFrontRest, texel, 0), backHere = texelFetch(uBackNormal, texel, 0);
  int code = codeOf(frontRest.w), kind = KIND(code);
  vec3 ray = uForward + uRayX * (vUv.x * 2.0 - 1.0) + uRayY * (vUv.y * 2.0 - 1.0);
  float stretch = length(ray), eyeDistance = stretch * (front.w + uFocusZ);
  vec3 view = ray / stretch, point = uEye + view * eyeDistance;
  float straight = max(backHere.w - front.w, 0.0) * stretch;
  vec3 aura = min(textureLod(uAura, vUv + 0.07 * normalize(front.xyz).xy, 0.0).rgb, vec3(0.35));
  vec3 light;
  int flavourSeen = -1;

  if (kind == DROP) {
    vec3 normal = normalize(front.xyz);
    if (dot(normal, view) > -0.03) normal = normalize(normal - (dot(normal, view) + 0.03) * view);
    vec3 back = length(backHere.xyz) > 0.2 ? normalize(backHere.xyz) : view;
    light = liquidSeen(point, view, normal, back, straight, DROP_MEDIUM(code), min(log2(max(turn * 420.0, 1.0)), 3.5), aura);
  } else {
    int core = CORE(code), flavour = flavourSeen = MEDIUM(code); // the core is -1 where the jelly has no pocket
    float strength = frontRest.w < 0.0 ? CLEAR_STRENGTH : STRENGTH;
    if (core >= 0) openCore(core);
#ifndef PLAIN
    if (core >= 0 && kind != 0) {
      Opening opening = lookInto(frontRest.xyz, toRest * view, straight);
      if (opening.through) {
#ifdef BEHIND
        discard;
#else
        outColor = developed(textureLod(uScene, vUv, 0.0).rgb);
        return;
#endif
      }
      if (opening.met) {
        // The cut is open here, so what shows is the wall of the pocket behind it, or the liquid in it.
        kind = 0;
        front = vec4(opening.normal, front.w + opening.way / stretch);
        frontRest.xyz = opening.rest;
        point += view * opening.way;
        eyeDistance += opening.way;
        straight = max(straight - opening.way, 0.0);
      }
    }
#endif
    // The colours of the star run across its face.
    vec3 run = flavour == STAR ? vec3(0.0, 0.0, -0.90 * uClock) : vec3(0.0);
    frontRest.xyz += run;
    vec3 normal = normalize(front.xyz);
    if (dot(normal, view) > -0.06) normal = normalize(normal - (dot(normal, view) + 0.06) * view);
    if (flavour == BURR) light = burrSeen(view, normal, frontRest.x, lifeAt(texel) > 0.99);
    else {
      float reflectance = fresnel(-dot(normal, view), IOR);
      vec3 reflection = min(mirrored(reflect(view, normal), max(kind == 1 ? 0.0 : 0.6, log2(max(turn, 1e-5) * 420.0))), vec3(16.0));
      // A flat face would show the window as a white sheet, so there it only adds a sheen.
      float flatness = kind == 1 ? 1.0 : 1.0 - smoothstep(0.001, 0.005, turn);
      reflection *= mix(1.0, min(1.0, 0.16 / (reflectance * luminance(reflection) + 1e-3)), flatness);

      vec3 inward = refract(view, normal, 1.0 / IOR);
      Hit hit = traceInside(point, inward, straight, min(straight * 1.8 + 0.5, 3.6));
      Medium medium = Medium(uAbsorb[flavour] * strength, uScatter[flavour]);
      float milk = smoothstep(1.0, 4.0, medium.scatter.g), jitter = 0.5 + mix(0.3, 0.06, milk) * (interleavedNoise(gl_FragCoord.xy) - 0.5);
      Lit lit = litAt(normal, point, inward, hit.way, uTexture[flavour].z, milk, aura);
      // Thin jelly still reads as coloured, so the first bit of the way counts for more.
      float skin = 0.45 * (1.0 - exp(-22.0 * hit.way));
      vec3 extinction = medium.absorb + 0.6 * medium.scatter, scattered, through, endRest = hit.rest + run;
      Pocket pocket = Pocket(false, 0.0, 0.0, 0.0, 0.0, 0.0);
      bool varied = uPattern[flavour] >= 0;
      if ((varied || core >= 0) && (!hit.known || !belongs(frontRest.xyz, endRest, hit.way)))
        endRest = frontRest.xyz + (core >= 0 ? toRest * inward : inward) * hit.way;
      if (core >= 0) pocket = meetCore(frontRest.xyz, endRest, hit.way);
      if (varied || pocket.met) {
        Dye depth, outside = dyeAt(flavour, frontRest.xyz, 0.02);
        scattered = scatterThrough(hit.way, frontRest.xyz, endRest, flavour, core >= 0 ? LIQUID(core) : 0, pocket, strength, lit, uFine ? 4 : 3, jitter, depth);
        through = exp(-(depth.absorb + 0.6 * depth.scatter) - (outside.absorb * strength + 0.6 * outside.scatter) * skin);
        medium = Medium(depth.absorb / hit.way, depth.scatter / hit.way);
        extinction = pocket.met ? outside.absorb + 0.6 * outside.scatter : medium.absorb + 0.6 * medium.scatter;
      } else {
        scattered = scatterAlong(hit.way, medium, lit, uFine ? 3 : 2, jitter);
        through = exp(-extinction * (hit.way + skin));
      }

      // Milk gives back so much light that it would have no shape, so it only comes near to white.
      if (milk > 0.0) scattered = mix(scattered, MILK * (1.0 - exp(-scattered / MILK)), milk);

      float blur = uTexture[flavour].x * (0.6 + 1.6 * hit.way), inner = fresnel(max(dot(inward, hit.normal), 0.0), 1.0 / IOR);
      vec3 leaving = refract(inward, -hit.normal, IOR);
      if (pocket.met && pocket.leave > hit.way - 0.01 && !wetAtLast(pocket) && coreAt(endRest) < -0.01) {
        // It comes out of the open side of a pocket, where there is no surface.
        inner = 0.0;
        leaving = inward;
      }
      vec3 beyond = vec3(0.0);
      if (inner < 0.995) beyond = (1.0 - inner) * min(behindIt(hit.point, leaving, blur), vec3(2.2));
      if (inner > 0.02) {
        // The light that is mirrored on the far side has gone about as far again before it leaves.
        vec3 bounced = reflect(inward, hit.normal);
        beyond += inner * (min(mirrored(bounced, blur + 1.5), vec3(3.0)) * exp(-(medium.absorb + 0.6 * medium.scatter) * 0.7 * hit.way) + 0.7 * scattered);
      }
      light = beyond * through + scattered;
#ifndef PLAIN
      float pixel = 2.0 * length(uRayY) * eyeDistance / float(textureSize(uFrontNormal, 0).y);
      if (varied && isFruit(uPattern[flavour])) {
        int pattern = uPattern[flavour];
        float cover;
        vec4 seed = seedOn(pattern, frontRest.xyz, endRest, pixel * distance(frontRest.xyz, endRest) / hit.way, cover);
        if (seed.w >= 0.0) {
          Dye flesh = dyeAt(flavour, frontRest.xyz, 0.03);
          vec3 total = flesh.absorb + flesh.scatter, veil = exp(-total * seed.w * hit.way);
          float glint = pow(max(dot(seed.xyz, normalize(uToKey - view)), 0.0), 40.0);
          // The flesh in front of it still scatters what light it did, less what came from behind the seed.
          light = mix(light, SEED_COLOR(pattern) * (1.4 + lit.sky) * veil + 0.5 * glint * veil + scattered * (1.0 - veil), cover);
        }
      }
      if (pocket.met) light = withPocket(light, inward, frontRest.xyz, endRest, hit.way, pocket, core, extinction, scattered);
      if (uFine) {
        vec4 bubble = bubbles(frontRest.xyz, endRest, uTexture[flavour].y, normalize(uToKey - view * 0.4), pixel);
        if (bubble.w > 0.0 && !(pocket.met && bubble.z > pocket.enter && bubble.z < pocket.leave))
          light = mix(light, bubble.x * (lit.sky + 1.4) * exp(-extinction * bubble.z) + light * 0.55, bubble.y);
      }
#endif
      if (flavour == STAR || flavour == GOLD) {
        // Gifts have a light of their own, and sparks run over them.
        Dye own = dyeAt(flavour, frontRest.xyz, 0.04);
        vec3 grid = frontRest.xyz * 7.0 - 1.7 * run, spark = hash33(floor(grid));
        float glint = pow(max(1.0 - 2.2 * length(fract(grid) - 0.3 - 0.4 * spark), 0.0), 2.0) * pow(0.5 + 0.5 * sin(uClock * 5.0 + 40.0 * spark.x), 6.0);
        light += exp(-0.8 * own.absorb) * (0.34 + 0.10 * sin(uClock * 4.0)) + 9.0 * glint;
      }
      light = light * (1.0 - reflectance) + reflection * reflectance + tipOn(point, normal, view);
    }
  }
  if (uCalm > 0.0 && kind != DROP && flavourSeen != BURR) {
    // Weightless, the pieces lose their light and take on the colour of the sky, and what is whole has more of it.
    float life = lifeAt(texel), cold = uCalm * (1.0 - smoothstep(0.0, COOLS, life));
    light = mix(light, 0.12 * light + 0.21 * min(luminance(light), 1.2) * vec3(0.24, 0.72, 0.86) + vec3(0.009, 0.032, 0.041), cold) * (1.0 + 0.40 * uCalm * step(0.99, life));
  }
  if (uCalm < 1.0 && kind != DROP && flavourSeen != BURR) {
    // The light has gone out of a jelly that was only nicked, and the night shines on it. It has had its cut.
    float life = lifeAt(texel), spent = (1.0 - uCalm) * smoothstep(0.95, NICKED, life) * step(0.5 * (COOLS + NICKED), life);
    float bright = min(1.5 * luminance(light), 1.4);
    light = mix(light, 0.10 * light + bright * mix(vec3(0.10, 0.16, 0.62), vec3(0.42, 0.56, 1.0), min(bright, 1.0)), spent);
  }
  light = max(light, 0.0);
#ifdef BEHIND
  outColor = vec4(min(light, vec3(12.0)), 1.0);
#else
  outColor = developed(light);
#endif
}
