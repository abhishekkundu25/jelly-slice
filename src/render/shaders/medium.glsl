// What light meets at a point of the jelly at rest.
//
// The colours of a pattern lie in bands. `roundsAt` counts the rounds of bands up to a point, and the block holds the
// sum of all bands up to each. So the mean of any stretch is one difference, exact however many bands it crosses, and
// a stretch is never shorter than the width over which the bands blend. That also keeps their edges smooth.
//
// In a fruit the bands are rings around the vertical, from the middle at 0 to the outside of the rind at 1.
#define BANDS 8
#define WORDS 24
uniform vec3 uAbsorb[MEDIA];
uniform vec3 uScatter[MEDIA];
uniform int uPattern[MEDIA]; // which pattern, or -1
layout(std140) uniform Patterns { vec4 uWords[PATTERNS * WORDS]; }; // see media.ts
#define WORD(pattern, i) uWords[(pattern) * WORDS + (i)]
#define ROUNDS(pattern) WORD(pattern, 16) // along each axis, and how wide the bands blend
#define TWIST(pattern) WORD(pattern, 17) // rounds on the way around the middle, swirl, 1 for a fruit, stripes on the rind
#define GRAIN(pattern) WORD(pattern, 18) // segments, rays, edge of the cells that hold one seed each, share of them that do
#define SEEDS(pattern) WORD(pattern, 19) // half length, half width, and between which radii they are
#define SEED_COLOR(pattern) WORD(pattern, 20).rgb
#define ACCENT_ABSORB(pattern) WORD(pattern, 21).rgb // of stripes, rays and the skins between segments
#define ACCENT_SCATTER(pattern) WORD(pattern, 22).rgb

// Half of how thick the skin between two segments is.
const float SKIN = 0.014;

struct Dye {
  vec3 absorb;
  vec3 scatter;
};

bool isFruit(int pattern) { return TWIST(pattern).z > 0.0; }

float roundsAt(int pattern, vec3 rest) {
  vec4 rounds = ROUNDS(pattern), twist = TWIST(pattern);
  // The outer rings are the thinnest.
  if (twist.z > 0.0) return min(dot(rest.xz, rest.xz), 1.0);
  float at = dot(rest, rounds.xyz);
  if (twist.x > 0.0) at += twist.x * atan(rest.z, rest.x + 1e-5) / 6.2831853;
  if (twist.y > 0.0) {
    vec3 q = rest * 3.4;
    q += 1.3 * sin(q.yzx * 1.3 + vec3(0.4, 2.1, 4.4));
    q += 0.6 * sin(q.zxy * 2.1 + vec3(1.9, 0.3, 3.2));
    at += twist.y * (sin(q.x) + sin(q.y + 0.7) * 0.6 + sin(q.z) * 0.8);
  }
  return at;
}

Dye upTo(int pattern, float at) {
  float rounds = floor(at), f = (at - rounds) * float(BANDS);
  int band = min(int(f), BANDS - 1);
  f -= float(band);
  vec3 a = band > 0 ? WORD(pattern, band - 1).rgb : vec3(0.0), s = band > 0 ? WORD(pattern, BANDS + band - 1).rgb : vec3(0.0);
  return Dye(
    rounds * WORD(pattern, BANDS - 1).rgb + mix(a, WORD(pattern, band).rgb, f),
    rounds * WORD(pattern, 2 * BANDS - 1).rgb + mix(s, WORD(pattern, BANDS + band).rgb, f));
}

Dye between(int pattern, float from, float to) {
  // Behind the middle the angle jumps by one turn.
  float spin = TWIST(pattern).x;
  if (spin > 0.0) to += spin * floor((from - to) / spin + 0.5);
  float middle = 0.5 * (from + to), reach = 0.5 * max(abs(to - from), ROUNDS(pattern).w);
  // Rounds repeat, but a fruit ends at its rind.
  if (isFruit(pattern)) middle = clamp(middle, reach, 0.9999 - reach);
  else middle -= floor(middle);
  Dye a = upTo(pattern, middle - reach), b = upTo(pattern, middle + reach);
  return Dye((b.absorb - a.absorb) / (2.0 * reach), (b.scatter - a.scatter) / (2.0 * reach));
}

// Adds what differs around the middle of a fruit: stripes on the rind, rays in the flesh or the skins of its segments.
// Between two points, which can be the same.
Dye dress(int pattern, Dye dye, vec3 from, vec3 to) {
  vec3 rest = 0.5 * (from + to);
  float stripes = TWIST(pattern).w, segments = GRAIN(pattern).x, rays = GRAIN(pattern).y;
  float r = length(rest.xz) + 1e-4, angle = atan(rest.z, rest.x + 1e-5) / 6.2831853, share = 0.0;
  if (stripes > 0.0 && r > 0.9) {
    // Jagged like on a melon: the edge of each stripe wanders with the height.
    float wander = 0.16 * sin(rest.y * 19.0 + 40.0 * angle) + 0.1 * sin(rest.y * 47.0 - 90.0 * angle) + 0.06 * sin(rest.y * 101.0 + 230.0 * angle);
    share = smoothstep(-0.12, 0.12, cos(6.2831853 * angle * stripes) + wander + 0.1) * smoothstep(0.925, 0.945, r);
  }
  if (segments > 0.0 && r < 0.9) {
    // A skin is flat, so the way through it is known exactly however long the step is.
    float turn = (floor(angle * segments + 0.2) + 0.3) / segments * 6.2831853;
    vec2 across = vec2(-sin(turn), cos(turn));
    float a = dot(from.xz, across), b = dot(to.xz, across), middle = 0.5 * (a + b), reach = 0.5 * max(abs(b - a), 0.012);
    share = max(min(middle + reach, SKIN) - max(middle - reach, -SKIN), 0.0) / (2.0 * reach);
  }
  if (rays > 0.0) {
    float ray = 0.5 + 0.5 * sin(6.2831853 * angle * rays + 1.5 * sin(6.2831853 * angle * 7.0));
    share = 0.6 * ray * ray * smoothstep(0.9, 0.35, r) * smoothstep(0.2, 0.4, r);
  }
  return Dye(mix(dye.absorb, ACCENT_ABSORB(pattern), share), mix(dye.scatter, ACCENT_SCATTER(pattern), share));
}

// What a point looks like from outside, where light has gone about `depth` rounds deep.
Dye dyeAt(int medium, vec3 rest, float depth) {
  int pattern = uPattern[medium];
  if (pattern < 0) return Dye(uAbsorb[medium], uScatter[medium]);
  float at = roundsAt(pattern, rest);
  Dye dye = between(pattern, at - depth, at + depth);
  if (isFruit(pattern)) dye = dress(pattern, dye, rest, rest);
  return dye;
}
