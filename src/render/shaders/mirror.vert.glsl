// Jelly reflected in the table plane.
precision highp float;
in vec3 position;
in vec3 normal;
in float code;
in vec3 rest;
in float gap;
out vec3 vNormal;
out vec3 vWorld;
out float vGap;
out vec3 vRest;
flat out int vFlavour;
flat out int vCore;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
void main() {
  vNormal = normal;
  vWorld = position;
  vGap = gap;
  vRest = rest;
  int packed = codeOf(code);
  vFlavour = MEDIUM(packed);
  vCore = CORE(packed);
  gl_Position = projectionMatrix * viewMatrix * vec4(position.x, -position.y, position.z, 1.0);
}
