// One peeled face of the jelly. A closed seam is no face, so its faces are dropped.
in vec3 vNormal;
in vec3 vRest;
in float vZ;
in float vGap;
in float vHeight;
flat in float vCode;
layout(location = 0) out vec4 outNormalZ;
layout(location = 1) out vec4 outRestCode;
uniform sampler2D uPrevious;
uniform sampler2D uPreviousRest;
uniform vec2 uPreviousScale; // from pixels here to those there

const float SEAM = 0.004;
const int DROP = 3;

void main() {
  if (vGap < SEAM) discard;
#ifdef BEHIND
  ivec2 there = ivec2(gl_FragCoord.xy * uPreviousScale);
  float previous = texelFetch(uPrevious, there, 0).w;
#ifdef FRONT
  // The layer before has twice the resolution, so on a slope its depth is off by part of a pixel, and a face could follow
  // itself. Jelly right behind the liquid that lies on it is another face.
  float off = 0.75 * fwidth(vZ);
  if (previous < -50.0 || vZ < previous + 0.0015) discard;
  if (vZ < previous + 0.0015 + off && (KIND(codeOf(texelFetch(uPreviousRest, there, 0).w)) == DROP) == (KIND(codeOf(vCode)) == DROP)) discard;
#else
  if (previous < 50.0 && vZ < previous + 0.0005) discard;
#endif
#endif
  outNormalZ = vec4(normalize(vNormal), vZ);
  outRestCode = vec4(vRest, vCode);
}
