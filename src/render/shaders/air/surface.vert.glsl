precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec3 rest;
in float code;
in float gap; // here how much life is in it: 1 for a whole jelly, and less for a piece that has cooled down
out vec3 vNormal;
out vec3 vRest;
out float vZ;
flat out float vLife;
flat out float vCode;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uFocusZ;
uniform float uCalm;
void main() {
  vNormal = normal;
  vRest = rest;
  vCode = code;
  vLife = gap;
  vec4 view = viewMatrix * vec4(position, 1.0);
  vZ = -view.z - uFocusZ;
  gl_Position = projectionMatrix * view;
  // In a sky full of pieces what is whole shows before them. The blade reaches it there too.
  if (uCalm > 0.5 && gap > 0.99 && KIND(codeOf(code)) != 3) gl_Position.z -= 0.03 * gl_Position.w;
}
