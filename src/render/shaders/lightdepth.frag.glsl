// Optical depth along the light. The ground projection mirrors winding, so back-facing means lit.
//
// A ray adds what lies under each face that it enters by and takes away what lies under each that it leaves by, so the
// faces need not know each other. For flat bands of colour that still works: on top of the mean of all bands each face
// adds how much the bands below it differ from that mean, which never grows large.
in float vHeight;
in vec3 vRest;
flat in int vFlavour;
flat in int vCore;
flat in float vStrength;
out vec4 outColor;
uniform vec3 uLight;

const float LIQUID_SHARE = 0.45;

vec3 extinctionOf(vec3 absorb, vec3 scatter) { return absorb + 0.3 * scatter; }

void main() {
  float lit = gl_FrontFacing ? -1.0 : 1.0;
  float path = lit * vHeight / abs(uLight.y);
  vec3 extinction = extinctionOf(uAbsorb[vFlavour], uScatter[vFlavour]);
  if (vCore >= 0) {
    int liquid = LIQUID(vCore);
    extinction = mix(extinction, extinctionOf(uAbsorb[liquid], uScatter[liquid]) * FULLNESS(vCore), LIQUID_SHARE);
  }
  vec3 depth = extinction * path;
  int pattern = uPattern[vFlavour];
  if (pattern >= 0 && TWIST(pattern).xyz == vec3(0.0)) {
    float at = roundsAt(pattern, vRest);
    Dye below = upTo(pattern, at);
    vec3 differs = extinctionOf(below.absorb - at * uAbsorb[vFlavour], below.scatter - at * uScatter[vFlavour]);
    depth += lit * differs / max(dot(ROUNDS(pattern).xyz, -uLight), 0.05);
  }
  outColor = vec4(depth * vStrength, max(lit, 0.0));
}
