// Finds the blocks where the shadow in keymap.frag has a soft border. Red: something is within its reach.
// Green: nothing but jelly is.
out vec4 outColor;
uniform sampler2D uCover;
uniform vec3 uRegion;
uniform float uTop; // no light leaves higher than this

void main() {
  ivec2 here = ivec2(gl_FragCoord.xy);
  float block = 2.0 * uRegion.z / float(COVER_SIZE);
  // Neighbouring texels blend, which adds less than one block to every distance.
  int reach = int(ceil(shadowRadius(uTop) / block + 0.1));
  float some = 0.0, all = 1.0;
  for (int y = -reach; y <= reach; y++)
    for (int x = -reach; x <= reach; x++) {
      vec4 cover = texelFetch(uCover, clamp(here + ivec2(x, y), 0, COVER_SIZE - 1), 0);
      some = max(some, cover.r);
      all = min(all, cover.g);
    }
  outColor = vec4(some, all, 0.0, 1.0);
}
