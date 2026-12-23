// How deep the puddles are, from the grid on which they flow. A cubic B-spline over the cells hides them.
layout(location = 0) out vec4 outShape; // the depth and its slope
layout(location = 1) out vec4 outDye;
uniform sampler2D uCells; // how deep each liquid is
uniform vec3 uDyes[4];

vec4 cellAt(ivec2 cell) {
  return any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, textureSize(uCells, 0))) ? vec4(0.0) : texelFetch(uCells, cell, 0);
}

void main() {
  vec2 p = gl_FragCoord.xy / float(FINE) - 0.5, f = fract(p), g = 1.0 - f;
  ivec2 first = ivec2(floor(p)) - 1;
  vec2 w[4] = vec2[4](g * g * g / 6.0, (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0, (4.0 - 6.0 * g * g + 3.0 * g * g * g) / 6.0, f * f * f / 6.0);
  vec2 d[4] = vec2[4](-0.5 * g * g, 1.5 * f * f - 2.0 * f, 2.0 * g - 1.5 * g * g, 0.5 * f * f);
  vec4 depths = vec4(0.0);
  vec2 slope = vec2(0.0);
  for (int j = 0; j < 4; j++)
    for (int i = 0; i < 4; i++) {
      vec4 cell = cellAt(first + ivec2(i, j));
      depths += w[i].x * w[j].y * cell;
      slope += vec2(d[i].x * w[j].y, w[i].x * d[j].y) * dot(cell, vec4(1.0));
    }
  float depth = dot(depths, vec4(1.0));
  outShape = vec4(depth, slope / CELL, 1.0);
  outDye = vec4(mat4x3(uDyes[0], uDyes[1], uDyes[2], uDyes[3]) * depths / max(depth, 1e-5), 1.0);
}
