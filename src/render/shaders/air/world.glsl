uniform vec2 uHalf; // of the picture, in metres
uniform vec2 uDrift; // how far the eye has moved, and with it what is far away
uniform float uCalm; // 1 while nothing weighs anything
uniform float uBang; // 1 when gravity comes back, then less

// How high a place of the picture is above the world from which jellies are tossed, in heights. Weightless, it sinks away.
// sky.ts has the same.
float aboveWorld(vec2 at) {
  vec2 p = at / uHalf.y - vec2(0.12 * uDrift.x / uHalf.y, 0.03 * uDrift.y + WORLD_TOP - 0.75 * uCalm + 0.05 * uBang);
  return length(p + vec2(0.0, WORLD_RADIUS)) - WORLD_RADIUS;
}
