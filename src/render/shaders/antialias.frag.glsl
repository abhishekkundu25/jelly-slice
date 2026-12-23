in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec4 uSourceFrame; // from a place on screen to the same in uSource: scale and shift
uniform float uPower; // of the time stone

float lumaAt(vec2 uv) { return textureLod(uSource, uv, 0.0).a; }

vec3 smoothEdge(vec2 uv, vec2 t) {
  vec4 m = textureLod(uSource, uv, 0.0);
  float n = lumaAt(uv + vec2(0, t.y)), s = lumaAt(uv - vec2(0, t.y));
  float e = lumaAt(uv + vec2(t.x, 0)), w = lumaAt(uv - vec2(t.x, 0));
  float high = max(m.a, max(max(n, s), max(e, w)));
  float low = min(m.a, min(min(n, s), min(e, w)));
  float range = high - low;
  if (range < max(0.015, high * 0.035)) return m.rgb;
  float nw = lumaAt(uv + vec2(-t.x, t.y)), ne = lumaAt(uv + t);
  float sw = lumaAt(uv - t), se = lumaAt(uv + vec2(t.x, -t.y));
  float acrossY = abs(nw + sw - 2.0 * w) + 2.0 * abs(n + s - 2.0 * m.a) + abs(ne + se - 2.0 * e);
  float acrossX = abs(nw + ne - 2.0 * n) + 2.0 * abs(w + e - 2.0 * m.a) + abs(sw + se - 2.0 * s);
  bool horizontal = acrossY >= acrossX;
  float one = horizontal ? s : w, two = horizontal ? n : e;
  float g1 = abs(one - m.a), g2 = abs(two - m.a);
  float stepLength = horizontal ? t.y : t.x;
  if (g1 >= g2) stepLength = -stepLength;
  float localMean = 0.5 * (m.a + (g1 >= g2 ? one : two));
  float gradient = 0.25 * max(g1, g2);
  vec2 edge = uv + (horizontal ? vec2(0, 0.5 * stepLength) : vec2(0.5 * stepLength, 0));
  vec2 along = horizontal ? vec2(t.x, 0) : vec2(0, t.y);
  vec2 a = edge, b = edge;
  float da = 0.0, db = 0.0;
  bool doneA = false, doneB = false;
  float stride = 1.0;
  for (int i = 0; i < 9; i++) {
    if (!doneA) { a -= along * stride; da = lumaAt(a) - localMean; doneA = abs(da) >= gradient; }
    if (!doneB) { b += along * stride; db = lumaAt(b) - localMean; doneB = abs(db) >= gradient; }
    if (doneA && doneB) break;
    if (i > 2) stride = 1.5;
    if (i > 5) stride = 3.0;
  }
  float lenA = horizontal ? uv.x - a.x : uv.y - a.y;
  float lenB = horizontal ? b.x - uv.x : b.y - uv.y;
  bool nearA = lenA < lenB;
  float offset = 0.5 - min(lenA, lenB) / (lenA + lenB);
  bool correct = ((nearA ? da : db) < 0.0) != (m.a - localMean < 0.0);
  float blend = correct ? offset : 0.0;
  float average = (2.0 * (n + s + e + w) + nw + ne + sw + se) / 12.0;
  float sub = clamp(abs(average - m.a) / range, 0.0, 1.0);
  sub = smoothstep(0.0, 1.0, sub);
  blend = max(blend, sub * sub * 0.6);
  return textureLod(uSource, uv + (horizontal ? vec2(0, blend * stepLength) : vec2(blend * stepLength, 0)), 0.0).rgb;
}

void main() {
  vec2 at = vUv * uSourceFrame.xy + uSourceFrame.zw;
  vec3 c = smoothEdge(at, 1.0 / vec2(textureSize(uSource, 0)));
  vec2 outward = vUv - 0.5;
  vec2 split = outward * dot(outward, outward) * 0.022 * uPower;
  if (uPower > 0.0) {
    c.r = textureLod(uSource, at - split * uSourceFrame.xy, 0.0).r;
    c.b = textureLod(uSource, at + split * uSourceFrame.xy, 0.0).b;
  }
  outColor = vec4(c + grain(gl_FragCoord.xy), 1.0);
}
