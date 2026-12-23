// The pockets of liquid in jellies, written by cores.ts.
#define BLOBS 3
layout(std140) uniform Pockets {
  mat4 uForms[2 * MOULDS_IN_USE]; // for each form the places of its blobs, with the radius of a ring around the vertical, and their radii. The last column of the first is a ball around all of it
  mat4 uPockets[2 * CORES];
};
#define TO_REST(core) mat3(uPockets[2 * (core)]) // turns directions in the world into those at rest
#define FORM(core) (int(uPockets[2 * (core)][0].w + 0.5) & 31)
#define JELLY(core) (int(uPockets[2 * (core)][0].w + 0.5) >> 5) // the medium around the pocket
#define LIQUID(core) int(uPockets[2 * (core)][1].w + 0.5)
#define FULLNESS(core) uPockets[2 * (core)][2].w
#define LEVEL(core) uPockets[2 * (core)][3] // the liquid is where dot(xyz, rest) - rest·curve·rest < w
#define AIR(core) uPockets[2 * (core) + 1] // the curve, as xx, yy, zz and xy, yz, zx, and the grid of an open pocket, see core.glsl
#define BALL(form) uForms[2 * (form)][3]
