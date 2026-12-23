// Puddles and loose liquid at full size, over the finished jelly. Both are shaded alike and their surfaces blend where
// they meet, so that a stream and the puddle it feeds are one body.
//
// Two draws do it, because the picture behind cannot be read while it is drawn on, and a copy of it costs more than all
// of this. The first multiplies the picture by what the liquid lets through, and the second adds what it shows.
in vec2 vUv;
out vec4 outColor;
uniform bool uDims; // whether this is the first draw
uniform sampler2D uScene; // what is behind the first layer
uniform sampler2D uFrontNormal;
uniform sampler2D uFrontRest;
uniform sampler2D uBackNormal;
uniform sampler2D uOpaqueDepth;
uniform vec3 uAbsorb[MEDIA];
uniform vec4 uToPane; // from a place on screen to the same in the first layer: scale and shift
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec3 uRayX;
uniform vec3 uRayY;
uniform vec2 uClip;
uniform float uFocusZ;
uniform bool uToolPresent;

// Surfaces that are this near blend.
const float MELT = 0.12;

float depthOf(vec3 p) { return dot(p - uEye, uForward) - uFocusZ; }

bool isLiquid(float packed) {
  int code = codeOf(packed);
  return KIND(code) == 3 && DROP_MEDIUM(code) >= FIRST_LIQUID;
}

// Whether a ray that has gone this far in liquid has run into jelly that stands in it.
bool inJelly(vec3 from, vec3 dir, float way) {
  vec3 p = from + dir * way;
  vec2 uv = onScreenAt(p) * uToPane.xy + uToPane.zw;
  float z = depthOf(p), jelly = textureLod(uFrontNormal, uv, 0.0).w;
  return z > jelly && z < jelly + 0.5 && !isLiquid(textureLod(uFrontRest, uv, 0.0).w);
}

// Follows a ray to the stone. If jelly is in the way it ends there, and `way` gets shorter.
bool meetJelly(vec3 from, vec3 dir, inout float way) {
  for (int i = 1; i <= 5; i++) {
    float high = way * float(i) / 5.0, low = high - way / 5.0;
    if (!inJelly(from, dir, high)) continue;
    for (int k = 0; k < 4; k++) {
      float middle = 0.5 * (low + high);
      if (inJelly(from, dir, middle)) high = middle; else low = middle;
    }
    way = high;
    return true;
  }
  return false;
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec3 ray = uForward + uRayX * (vUv.x * 2.0 - 1.0) + uRayY * (vUv.y * 2.0 - 1.0);
  float stretch = length(ray);
  vec3 view = ray / stretch;
  vec2 plane = uEye.xz - view.xz * uEye.y / min(view.y, -0.02), dx = dFdx(plane), dy = dFdy(plane);

  vec4 front = texelFetch(uFrontNormal, texel, 0);
  float code = texelFetch(uFrontRest, texel, 0).w, far = (front.w + uFocusZ) * stretch;
  float turn = max(length(dFdx(front.xyz)), length(dFdy(front.xyz))), pixel = 0.7 * length(dx);
  bool loose = front.w < 50.0 && isLiquid(code);
#ifdef AIRBORNE
  float along = -1.0;
#else
  float along = uPoolTop > 0.0 ? meetPuddle(uEye, view) : -1.0;
#endif
  bool lies = along > 0.0 && (loose || along < far);
  if (!lies && !loose) discard;

  bool first = lies && (!loose || along < far);
  vec3 point = uEye + view * (first ? along : far), normal = front.xyz, dye;
  if (lies) {
    vec3 level = levelAt(point.xz);
    if (first) turn = turnAt(point, level, pixel);
    normal = loose ? mix(level, normal, smoothstep(-MELT, MELT, along - far)) : level;
    dye = dyeOf(point.xz);
  }
  if (loose && !first) dye = uAbsorb[DROP_MEDIUM(codeOf(code))];
  normal = normalize(normal);
  if (dot(normal, view) > -0.02) normal = normalize(normal - (dot(normal, view) + 0.02) * view);
  if (uToolPresent) {
    float d = textureLod(uOpaqueDepth, vUv, 0.0).r * 2.0 - 1.0;
    if (2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - d * (uClip.y - uClip.x)) - uFocusZ < depthOf(point) - 0.004) discard;
  }

  vec3 inward = refract(view, normal, 1.0 / LIQUID_IOR), body = vec3(0.0), left = vec3(0.0);
  // A stream ends on its other side, except where it stands in the puddle.
  vec4 back = texelFetch(uBackNormal, texel, 0);
  float thick = max(back.w - front.w, 0.0) * stretch;
  vec3 leaves = point + inward * thick;
#ifdef AIRBORNE
  float free = 1.0;
#else
  float free = first ? 0.0 : smoothstep(0.0, 0.12, leaves.y - heightAt(leaves.xz) - 0.02);
#endif
  if (free > 0.0) {
    vec3 out2 = refract(inward, -normalize(back.xyz), LIQUID_IOR);
    if (out2 == vec3(0.0)) out2 = inward;
#ifdef AIRBORNE
    float reach = 0.6;
    vec3 room = 0.6 * (KEY + FILL);
#else
    float reach = out2.y < -0.01 ? min(leaves.y / -out2.y, 0.6) : 0.6;
    vec3 room = roomLight(leaves.xz);
#endif
    body = free * (textureLod(uScene, clamp(onScreenAt(leaves + out2 * reach), 0.0, 1.0), 0.0).rgb * passed(dye, thick) + cloudy(dye, thick, room));
  }
  if (free < 1.0) {
    float way = point.y / max(-inward.y, 0.05);
    bool stands = meetJelly(point, inward, way);
    vec2 foot = point.xz + inward.xz * way;
    vec3 through = (1.0 - free) * passed(dye, way);
    if (stands) left = through;
    else body += through * stoneBy(foot, dx, dy, vec4(0.0), passed(dye, min(point.y, uPoolTop)), 0.0);
    body += (1.0 - free) * cloudy(dye, way, roomLight(foot));
  }
  float cover = first ? coverOf(point, pixel) : 1.0;
  if (uDims) {
    outColor = vec4(mix(vec3(1.0), left * (1.0 - shineOf(view, normal)), cover), 1.0);
    return;
  }
  outColor = vec4(cover * withShine(body, point, view, normal, blurOf(turn)), 0.0);
}
