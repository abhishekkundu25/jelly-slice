// The light around what is special: gifts shine, and hazards smoulder. It stands behind all jelly.
precision highp float;
precision highp int;
uniform vec4 uHalos[HALOS]; // place on the picture in metres, radius, kind
uniform vec3 uHaloLight[HALOS];
uniform vec2 uHalf;
out vec2 vAt;
flat out int vKind;
flat out vec3 vLight;
void main() {
  vec4 halo = uHalos[gl_InstanceID];
  vAt = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2.0 - 1.0;
  vLight = uHaloLight[gl_InstanceID];
  vKind = int(halo.w + 0.5);
  gl_Position = vec4((halo.xy + vAt * halo.z) / uHalf, 0.0, 1.0);
}
