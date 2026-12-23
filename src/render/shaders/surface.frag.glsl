// One peeled interface of the jelly. A closed seam is not an interface, so its faces are dropped.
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
uniform sampler2D uOpaqueDepth;
uniform vec2 uTargetSize; // of the whole screen at this resolution
uniform vec2 uCorner; // where the target begins on it
uniform vec2 uPreviousSize; // the same for the layer before
uniform vec2 uPreviousCorner;
uniform vec2 uClip;
uniform float uFocusZ;
uniform vec3 uEye;
uniform bool uToolPresent;

const float SEAM = 0.004;
const int DROP = 3;

void main() {
  if (vGap < SEAM) discard;
  vec2 uv = (gl_FragCoord.xy + uCorner) / uTargetSize;
#ifdef BEHIND
  ivec2 there = ivec2(uv * uPreviousSize) - ivec2(uPreviousCorner);
  float previous = texelFetch(uPrevious, there, 0).w;
#ifdef FRONT
  // The previous layer can have twice the resolution, so on a slope its depth is off by part of a pixel, and a face could
  // follow itself. Jelly right behind the liquid that lies on it is another face, and rays through it need it.
  float off = 0.75 * fwidth(vZ);
  if (previous < -50.0 || vZ < previous + 0.0015) discard;
  if (vZ < previous + 0.0015 + off && (KIND(codeOf(texelFetch(uPreviousRest, there, 0).w)) == DROP) == (KIND(codeOf(vCode)) == DROP)) discard;
#else
  if (previous < 50.0 && vZ < previous + 0.0005) discard;
#endif
#endif
#ifdef FRONT
  if (uToolPresent) {
    float d = texture(uOpaqueDepth, uv).r * 2.0 - 1.0;
    float opaqueZ = 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - d * (uClip.y - uClip.x)) - uFocusZ;
    if (vZ > opaqueZ + 0.004) discard;
  }
#ifndef AIRBORNE
  else if (-vHeight * (vZ + uFocusZ) > 0.004 * (uEye.y - vHeight)) discard; // behind the table by as much
#endif
#endif
  outNormalZ = vec4(normalize(vNormal), vZ);
  outRestCode = vec4(vRest, vCode);
}
