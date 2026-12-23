// The direct light that reaches the stone through the puddles and beside them, as a share of what would fall on it. Each
// point is a bit of light that enters the surface at a texel and lands where the liquid bends it to. So the curved rim
// gathers it in bright lines, and what lies behind a heap is in its shade. photon.frag.glsl draws the points.
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 aTile;
out vec3 vEnergy;
uniform sampler2D uPool;
uniform sampler2D uPoolDye;
uniform vec4 uPoolFrame;
uniform float uPoolTop;
uniform vec3 uToKey;
uniform float uTexel; // edge of a texel in the world

const float RADIUS = 2.0; // of a point, in texels, where the surface is flat

vec4 shapeAt(vec2 at) { return textureLod(uPool, at * uTexel * uPoolFrame.zw, 0.0); }

// Where light lands that enters at a texel, in texels. `way` is how far it goes through liquid.
vec2 landing(vec2 at, vec4 shape, out float way) {
  vec3 dir = refract(-uToKey, normalOf(shape), 1.0 / LIQUID_IOR);
  way = heightOf(shape.x) / max(-dir.y, 0.1);
  return at + dir.xz * way / uTexel;
}

void main() {
  vec2 at = aTile * float(TILE) + vec2(gl_VertexID % TILE, gl_VertexID / TILE) + 0.5;
  vec4 shape = shapeAt(at);
  float height = heightOf(shape.x), way, unused;
  vec2 lands = landing(at, shape, way);
  // Where light spreads its points are larger, or they would show one by one.
  vec2 right = landing(at + vec2(1.0, 0.0), shapeAt(at + vec2(1.0, 0.0)), unused) - lands, up = landing(at + vec2(0.0, 1.0), shapeAt(at + vec2(0.0, 1.0)), unused) - lands;
  float radius = RADIUS * clamp(sqrt(max(dot(right, right), dot(up, up))), 1.0, 4.0);
  float lit = 1.0;
  vec2 lean = uToKey.xz / uToKey.y;
  for (int k = 1; k <= 5; k++) {
    float rise = max(uPoolTop - height, 0.0) * float(k * k) / 25.0;
    lit = min(lit, 1.0 - smoothstep(0.0, 0.012, heightOf(shapeAt(at + lean * rise / uTexel).x) - height - rise - 0.002));
  }
  vec3 n = normalOf(shape);
  float enters = max(dot(n, uToKey), 0.0) / (n.y * uToKey.y);
  vEnergy = lit * enters * (way > 0.0 ? passed(textureLod(uPoolDye, at * uTexel * uPoolFrame.zw, 0.0).rgb, way) : vec3(1.0)) * 3.0 / (PI * radius * radius);
  gl_Position = vec4(lands * uTexel * uPoolFrame.zw * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 2.0 * radius;
}
