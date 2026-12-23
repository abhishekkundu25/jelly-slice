precision highp float;
precision highp int;
in vec3 position;
#ifdef JELLY
in vec3 normal;
in float code;
in vec3 rest;
out vec3 vRest;
flat out int vCore;
flat out int vFlavour;
flat out float vStrength;
#endif
out float vHeight;
out vec3 vNormal;
out vec2 vGround;
uniform mat4 modelMatrix;
uniform vec3 uLight;
uniform vec3 uRegion;

const float TOP = 12.0;

void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
#ifdef JELLY
  vNormal = normal;
  int packed = codeOf(code);
  vRest = rest;
  vFlavour = MEDIUM(packed);
  vCore = CORE(packed);
  vStrength = KIND(packed) == 3 ? (vFlavour < FIRST_LIQUID ? 6.0 : 1.5) : code < 0.0 ? 0.5 : 1.0;
#else
  vNormal = vec3(0.0);
#endif
  vHeight = p.y;
  vGround = p.xz - uLight.xz / uLight.y * p.y;
  gl_Position = vec4((vGround - uRegion.xy) / uRegion.z, 1.0 - 2.0 * clamp(p.y / TOP, 0.0, 1.0), 1.0);
}
