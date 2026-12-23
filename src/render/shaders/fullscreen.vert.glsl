precision highp float;
out vec2 vUv;
#ifdef BEYOND
uniform vec2 uReach; // how far the target goes beyond the picture, 1 when it ends with it
#endif
void main() {
  vUv = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
#ifdef BEYOND
  vUv *= uReach;
#endif
}
