// The pocket of liquid in a jelly that nothing has cut, see geometry/core.ts. It is a formula in the space of the jelly
// at rest, so it costs no triangles and moves with whatever the jelly does.
const float MELT = 0.1, NOWHERE = 1e3;

// What the blocks say about the pocket of this pixel. Read once, because a place in a block that is only known when the
// shader runs makes everything that uses it slow to compile.
vec4 blobAt[BLOBS];
vec3 blobRadii[BLOBS];
vec4 blobBall, airLevel;
mat4 airOf;
mat3 toRest;
float fullness;

void openCore(int core) {
  int form = FORM(core);
  mat4 places = uForms[2 * form], sizes = uForms[2 * form + 1];
  for (int i = 0; i < BLOBS; i++) {
    blobAt[i] = places[i];
    blobRadii[i] = sizes[i].xyz;
  }
  blobBall = places[3];
  airLevel = LEVEL(core);
  airOf = AIR(core);
  toRest = TO_REST(core);
  fullness = FULLNESS(core);
}

float coreAt(vec3 rest) {
  float d = NOWHERE;
  for (int i = 0; i < BLOBS; i++) {
    vec3 radii = blobRadii[i];
    vec4 at = blobAt[i];
    vec3 p = rest - at.xyz;
    if (at.w > 0.0) p = vec3(length(p.xz) - at.w, p.y, 0.0);
    p /= max(radii, 1e-6);
    vec3 q = p / max(radii, 1e-6);
    float k = sqrt(dot(p, p) + 1e-6);
    float one = radii.x > 0.0 ? k * (k - 1.0) / sqrt(dot(q, q) + 1e-6) : NOWHERE;
    float h = max(MELT - abs(d - one), 0.0) / MELT;
    d = min(d, one) - h * h * MELT * 0.25;
  }
  return d;
}

// How much of each corner of a grid in an open pocket is liquid, four corners in a word. See liquid/inside.ts.
layout(std140) uniform Shares {
  uvec4 uShares[1024];
};
#define NEVER 1e3
// From the share of liquid to the distance from its surface, for the kernel in liquid/inside.ts.
const float KERNEL_DEPTH = 0.138;

float cornerAt(int i) { return float((uShares[i >> 4][(i >> 2) & 3] >> uint((i & 3) << 3)) & 255u); }

// Direct3D copies a function to each place that calls it, and compiling every copy takes long. Whatever is needed for several
// points is therefore called in a loop, from one place.

// Above 0 in air, below in liquid. Near the surface it is the distance from there.
float airAt(vec3 rest) {
  if (airOf[0].w < 0.0) {
      return dot(airLevel.xyz, rest) - airLevel.w - dot(airOf[0].xyz, rest * rest) - 2.0 * dot(airOf[1].xyz, rest * rest.yzx);
  }
#ifdef PLAIN
  // An open pocket is taken as full or as empty.
  return fullness > 0.5 ? -1.0 : 1.0;
#else
  ivec3 size = ivec3(airOf[2].w, airOf[3].xy);
  vec3 p = clamp(rest * airOf[1].w + airOf[2].xyz, vec3(0.0), vec3(size) - 1.001), f = fract(p);
  ivec3 at = ivec3(p);
  int first = int(airOf[0].w) + at.x + size.x * (at.y + size.y * at.z);
  float share = 0.0;
  for (int i = 0; i < 8; i++) {
    ivec3 corner = ivec3(i & 1, (i >> 1) & 1, i >> 2);
    vec3 part = mix(1.0 - f, f, vec3(corner));
    share += part.x * part.y * part.z * cornerAt(first + corner.x + size.x * (corner.y + size.y * corner.z));
  }
  return KERNEL_DEPTH * (0.5 - share / 255.0);
#endif
}

// One of four corners of a cube that are equally far from each other.
vec3 tipOf(int i) { return vec3(i == 0 || i == 3 ? 1.0 : -1.0, i == 2 || i == 3 ? 1.0 : -1.0, i == 1 || i == 3 ? 1.0 : -1.0); }

// Out of the liquid, in the world.
vec3 airNormal(vec3 rest) {
  vec3 g = vec3(1e-6);
  if (airOf[0].w < 0.0) g = airLevel.xyz - 2.0 * (airOf[0].xyz * rest + airOf[1].xyz * rest.yzx + airOf[1].zxy * rest.zxy);
  else for (int i = 0; i < 4; i++) {
    vec3 e = 0.9 / airOf[1].w * tipOf(i);
    g += e * airAt(rest + e);
  }
  return normalize(g * toRest);
}

// The first two places where a ray crosses the surface of the liquid, as distances from `a`, where it is `over` above it.
vec2 crossings(vec3 a, vec3 dir, float room, float over) {
  if (airOf[0].w < 0.0) {
    float climb = dot(airLevel.xyz - 2.0 * (airOf[0].xyz * a + airOf[1].xyz * a.yzx + airOf[1].zxy * a.zxy), dir);
    float bend = dot(airOf[0].xyz, dir * dir) + 2.0 * dot(airOf[1].xyz, dir * dir.yzx), both = climb * climb + 4.0 * bend * over;
    if (both <= 0.0) return vec2(NEVER);
    float root = sqrt(both), side = over > 0.0 ? 1.0 : -1.0, steep = root - side * climb;
    float again = side * bend < -1e-5 ? 0.5 * (climb - side * root) / bend : NEVER;
    return vec2(steep > 1e-5 ? 2.0 * abs(over) / steep : NEVER, again > 0.0 ? again : NEVER);
  }
  vec2 found = vec2(NEVER);
#ifndef PLAIN
  float low = 0.0, before = over, high = 0.0, here = 0.0, middle = 0.0;
  // Twelve steps, and after one that has crossed the surface another look where a straight line between its ends would.
  bool closer = false;
  int i = 1;
  for (int n = 0; n < 14 && i <= 12; n++) {
    float t = closer ? middle : room * float(i) / 12.0, value = airAt(a + dir * t);
    if (closer) {
      float place = value > 0.0 == before > 0.0 ? mix(middle, high, value / (value - here)) : mix(low, middle, before / (before - value));
      if (found.x != NEVER) return vec2(found.x, place);
      found.x = place;
    } else {
      high = t;
      here = value;
      middle = mix(low, high, before / (before - here));
    }
    closer = !closer && here > 0.0 != before > 0.0;
    if (closer) continue;
    before = here;
    low = high;
    i++;
  }
#endif
  return found;
}

// Where a ray is in the pocket, as distances along it, and where it goes from air to liquid or back.
struct Pocket {
  bool met;
  float enter;
  float leave;
  float first;
  float second;
  float over; // how far above the liquid it enters, below zero in it
};

// Whether there is liquid where it leaves.
bool wetAtLast(Pocket pocket) {
  bool turned = pocket.first < pocket.leave && pocket.second >= pocket.leave;
  return pocket.over > 0.0 == turned;
}

Pocket meetCore(vec3 a, vec3 b, float len) {
  Pocket none = Pocket(false, 0.0, 0.0, 0.0, 0.0, 0.0);
  float reach = length(b - a);
  if (reach < 1e-3) return none;
  vec3 dir = (b - a) / reach;
  // Most rays through a small piece do not even come near.
  vec4 ball = blobBall;
  vec3 off = a - ball.xyz;
  float along = dot(off, dir), inside = along * along - dot(off, off) + ball.w * ball.w;
  if (inside <= 0.0) return none;
  float t = max(-along - sqrt(inside), 0.0), gone = min(sqrt(inside) - along, reach), d = 1.0, enter = 0.0;
  // At most 16 steps to the pocket, and then at most 14 through it.
  bool within = false;
  for (int i = 0, most = 16; i < most && t < (within ? reach : gone); i++) {
    d = coreAt(a + dir * t);
    bool met = within ? d > -0.002 : d < 0.002;
    if (met && within) break;
    if (!met) t += max(within ? -0.95 * d : 0.95 * d, 0.006);
    if (within || !met && (i < 15 || t >= gone || d > 0.02)) continue;
    within = true;
    enter = t;
    t += 0.02;
    most = i + 15;
  }
  if (!within) return none;
  float leave = min(t, reach);
  float over = airAt(a + dir * enter);
  vec2 cross2 = min(enter + crossings(a + dir * enter, dir, leave - enter, over), leave);
  float scale = len / reach;
  return Pocket(true, enter * scale, leave * scale, cross2.x * scale, cross2.y * scale, over);
}

// Outward, in the world.
vec3 coreNormal(vec3 rest) {
  vec3 g = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec3 e = 0.01 * tipOf(i);
    g += e * coreAt(rest + e);
  }
  return normalize(g * toRest);
}

// What shows through the open side of a pocket: its wall or the liquid.
struct Opening {
  bool met;
  bool through; // the ray leaves on the other side without meeting anything
  float way; // from the cut on, in the world
  vec3 rest;
  vec3 normal; // towards the eye
};

// `along` is the way of the ray at rest for one unit in the world, `room` how far the piece reaches.
Opening lookInto(vec3 rest, vec3 along, float room) {
  Opening opening = Opening(false, false, 0.0, rest, vec3(0.0));
  float speed = length(along), reach = room * speed;
  vec3 dir = along / speed;
  float down = 0.0, t = 0.0;
  for (int i = 0; i < 24 && (i == 0 || t < reach && t < down); i++) {
    float d = coreAt(rest + dir * t);
    if (i == 0) {
      if (d > -0.004) return opening;
      float over = airAt(rest);
      if (over <= 0.0) return opening; // liquid stands right behind the cut, which shows like a face of it
      down = crossings(rest, dir, min(reach, 2.5), over).x;
    }
    if (d > -0.002) break;
    t += max(-0.95 * d, 0.006);
  }
  opening.met = true;
  if (min(t, down) > reach) {
    opening.through = true;
    return opening;
  }
  if (down < t) {
    opening.normal = airNormal(rest + dir * down);
    t = down;
  } else opening.normal = -coreNormal(rest + dir * t);
  opening.way = t / speed;
  opening.rest = rest + dir * (t + 0.008);
  return opening;
}
