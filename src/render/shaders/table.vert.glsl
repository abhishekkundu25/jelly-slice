precision highp float;
in vec3 position;
in vec3 normal;
out vec3 vWorld;
out vec3 vNormal;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
void main() {
  vWorld = position;
  vNormal = normal;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
