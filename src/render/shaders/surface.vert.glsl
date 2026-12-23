precision highp float;
in vec3 position;
in vec3 normal;
in vec3 rest;
in float code;
in float gap;
out vec3 vNormal;
out vec3 vRest;
out float vZ;
out float vGap;
out float vHeight;
flat out float vCode;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform float uFocusZ;
void main() {
  vNormal = normal;
  vRest = rest;
  vCode = code;
  vGap = gap;
  vHeight = position.y;
  vec4 view = viewMatrix * vec4(position, 1.0);
  vZ = -view.z - uFocusZ;
  gl_Position = projectionMatrix * view;
}
