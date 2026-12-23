// What light does in the liquids on the table.
const float LIQUID_IOR = 1.45;

// A little liquid is coloured more than its depth alone would make it, so that a thin layer of honey is not water.
float steeped(float way) { return way + 0.4 * (1.0 - exp(-10.0 * way)); }

// The liquids scatter the colours that they do not absorb.
vec3 cloudOf(vec3 absorb) { return 0.8 * exp(-1.2 * absorb); }

vec3 passed(vec3 absorb, float way) { return exp(-(absorb + 0.3 * cloudOf(absorb)) * steeped(way)); }

// The smooth depth of a puddle fades out gently. Below RIM it counts as nothing, and above it as so much more that the
// surface ends in a round, steep rim.
const float RIM = 0.01, SWELL = 0.02;
// How steep the rim is where it meets the table.
const float STEEPEST = 2.2;

float heightOf(float depth) { return sqrt(max(depth - RIM, 0.0) * (depth + RIM + 2.0 * SWELL)); }

vec3 normalOf(vec4 shape) {
  vec2 slope = shape.x > RIM ? shape.yz * (shape.x + SWELL) / max(heightOf(shape.x), 1e-4) : vec2(0.0);
  slope /= sqrt(1.0 + dot(slope, slope) / (STEEPEST * STEEPEST));
  return normalize(vec3(-slope.x, 1.0, -slope.y));
}
