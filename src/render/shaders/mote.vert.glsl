// Streaks of green light that spiral into the jelly while time runs backwards. Each is a ribbon of
// SEGMENTS quads along its path that faces the eye.
precision highp float;
precision highp int;
precision highp sampler2D;
uniform mat4 uViewProjection;
uniform vec3 uEye;
uniform vec3 uForward;
uniform vec2 uClip;
uniform float uFocusZ;
uniform float uAspect;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uFrontNormal;
uniform vec3 uGoal;
uniform float uPhase;
uniform float uPower;
out vec2 vAcross;
out float vLight;
flat out float vSharpness;

float hash(float n) { return fract(sin(n * 78.233 + 1.7) * 43758.5453); }

vec3 path(float id, float life) {
  float angle = 6.2832 * hash(id + 11.0) + 3.2 * life * life;
  float far = mix(4.4, 0.3, pow(life, 1.5)) * (0.55 + 0.45 * hash(id + 17.0));
  float height = mix(0.1 + 3.2 * pow(hash(id + 23.0), 1.6), uGoal.y, life * life);
  return vec3(uGoal.x + cos(angle) * far, max(height, 0.03), uGoal.z + sin(angle) * far);
}

void main() {
  int corner = gl_VertexID % 6;
  float id = float(gl_VertexID / (6 * SEGMENTS));
  float along = float(gl_VertexID / 6 % SEGMENTS) + (corner == 1 || corner == 2 || corner == 4 ? 1.0 : 0.0);
  float side = corner == 2 || corner == 4 || corner == 5 ? 1.0 : -1.0;
  along /= float(SEGMENTS);

  float life = fract(uPhase * (0.7 + 0.6 * hash(id + 5.0)) + hash(id));
  float trail = 0.05 * smoothstep(0.0, 0.1, life);
  vec3 p = path(id, life - trail * along);
  vec4 here = uViewProjection * vec4(p, 1.0);
  vec4 next = uViewProjection * vec4(path(id, life - trail * along + 0.004), 1.0);
  vec2 heading = (next.xy / next.w - here.xy / here.w) * vec2(uAspect, 1.0);
  heading = normalize(heading + 1e-6);
  float size = 0.014 + 0.022 * pow(hash(id + 31.0), 4.0);
  // The head is round: its quad starts a little before the point itself.
  vec2 shift = vec2(-heading.y, heading.x) * side + (along == 0.0 ? heading : vec2(0.0));
  here.xy += shift * size * 4.0 / vec2(uAspect, 1.0);
  gl_Position = here;
  // The bright core stays about a pixel wide, or it would break up into dashes.
  float halfWidth = size * 4.0 / here.w * 0.5 * float(textureSize(uOpaqueDepth, 0).y);
  vSharpness = min(halfWidth * halfWidth, 60.0);

  vec2 uv = here.xy / here.w * 0.5 + 0.5;
  float d = textureLod(uOpaqueDepth, uv, 0.0).r * 2.0 - 1.0;
  float solid = 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - d * (uClip.y - uClip.x)) - uFocusZ;
  bool hidden = dot(p - uEye, uForward) - uFocusZ > min(solid, textureLod(uFrontNormal, uv, 0.0).w);
  vAcross = vec2(side, along);
  vLight = hidden ? 0.0 : uPower * smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.8, 1.0, life)) * (0.45 + 0.55 * hash(id + 41.0));
}
