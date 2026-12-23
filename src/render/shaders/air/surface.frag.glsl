// One peeled face of the jelly.
in vec3 vNormal;
in vec3 vRest;
in float vZ;
flat in float vLife;
flat in float vCode;
layout(location = 0) out vec4 outNormalZ;
layout(location = 1) out vec4 outRestCode;
uniform sampler2D uPrevious;
uniform sampler2D uPreviousRest;
uniform vec2 uPreviousScale; // from pixels here to those there
uniform vec2 uTargetSize;
uniform bool uPlunge; // whether pieces sink into the world

const int DROP = 3;

void main() {
  int code = codeOf(vCode);
  bool isDrop = KIND(code) == DROP;
  bool isHazard = !isDrop && code >> 2 == BURR;
  if ((vLife < 0.99 && !(isHazard && vLife > 0.5 * (ASLEEP + BROKEN))) || isDrop) {
    if (uPlunge && aboveWorld((gl_FragCoord.xy / uTargetSize * 2.0 - 1.0) * uHalf) < 0.0) discard;
    // What is left of a hazard crumbles.
    if (isHazard && hash12(floor(gl_FragCoord.xy * 0.34)) > 1.05 * vLife / BROKEN) discard;
  }
#ifdef BEHIND
  ivec2 there = ivec2(gl_FragCoord.xy * uPreviousScale);
  float previous = texelFetch(uPrevious, there, 0).w;
#ifdef FRONT
  // The layer before has twice the resolution, so on a slope its depth is off by part of a pixel, and a face could follow
  // itself. Jelly right behind the liquid that lies on it is another face.
  float off = 0.75 * fwidth(vZ);
  if (previous < -50.0 || vZ < previous + 0.0015) discard;
  if (vZ < previous + 0.0015 + off && (KIND(codeOf(texelFetch(uPreviousRest, there, 0).w)) == DROP) == isDrop) discard;
#else
  if (previous < 50.0 && vZ < previous + 0.0005) discard;
#endif
#endif
  // The normal is longer the more life there is.
  outNormalZ = vec4(normalize(vNormal) * (0.5 + 0.5 * vLife), vZ);
  outRestCode = vec4(vRest, vCode);
}
