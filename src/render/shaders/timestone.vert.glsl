// A square that faces the eye and holds the stone with its rings.
precision highp float;
precision highp int;
out vec3 vWorld;
uniform mat4 uViewProjection;
uniform vec3 uCenter;
uniform mat3 uFacing; // right, up, towards the eye
uniform float uExtent;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vWorld = uCenter + uFacing * vec3(corner * uExtent, 0.0);
  gl_Position = uViewProjection * vec4(vWorld, 1.0);
}
