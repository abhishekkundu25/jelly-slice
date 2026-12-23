// Depths of the front and back face of one layer side by side, so that a step along a ray reads both at once.
out vec4 outColor;
uniform sampler2D uFront;
uniform sampler2D uBack;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  outColor = vec4(texelFetch(uFront, at, 0).w, texelFetch(uBack, at, 0).w, 0.0, 1.0);
}
