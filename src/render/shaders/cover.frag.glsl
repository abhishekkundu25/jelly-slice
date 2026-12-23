// What stands in the light, in blocks of texels. Red: part of the block is covered. Green: all of it is,
// and by jelly alone.
// Goes from the maps to the blocks in two steps. In one step a few pixels would do all the work, and
// they would keep only a few cores of the GPU busy.
out vec4 outColor;
uniform sampler2D uDepth;
uniform sampler2D uFiner;
uniform bool uFirst;
uniform int uBlock; // texels across a block

const float TOOL_DEPTH = 10.0;

void main() {
  ivec2 corner = ivec2(gl_FragCoord.xy) * uBlock;
  vec2 cover = vec2(0.0, 1.0);
  for (int y = 0; y < uBlock; y++)
    for (int x = 0; x < uBlock; x++) {
      ivec2 at = corner + ivec2(x, y);
      vec2 here;
      if (uFirst) {
        vec4 depth = texelFetch(uDepth, at, 0);
        here = vec2(depth.w > 0.0, depth.w >= 1.0 && depth.r <= TOOL_DEPTH);
      } else here = texelFetch(uFiner, at, 0).rg;
      cover = vec2(max(cover.r, here.r), min(cover.g, here.g));
    }
  outColor = vec4(cover, 0.0, 1.0);
}
