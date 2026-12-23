// Every star is a small square that knows its place from its number alone.
out vec2 vAt;
out vec3 vLight;
uniform float uClock;
uniform float uPush;
uniform vec2 uStreak; // the way that the stars seem to have made while the picture was taken
uniform float uPixel; // metres across
float hash(float n) { return fract(sin(n * 91.345 + 3.7) * 47453.5453); }
void main() {
  float id = float(gl_InstanceID), deep = hash(id + 0.5), size = pow(hash(id + 0.2), 7.0);
  // The same number of stars for every shape of the picture.
  vec2 room = 1.15 * uHalf, home = vec2(hash(id), hash(id + 0.7)) * 2.0 - 1.0;
  float open = mix(1.0, 0.86 + 0.24 * deep, uCalm), near = mix(0.10, 0.55, deep * deep);
  vec2 at = mod(home * room * open - uDrift * near + room, 2.0 * room) - room;
  at *= 1.0 + 0.16 * near * uPush;
  vec2 corner = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2.0 - 1.0;
  float reach = max(mix(0.030, 0.105, size), 1.6 * uPixel);
  vec2 streak = uStreak * near;
  float along = length(streak);
  vec2 dir = along > 1e-4 ? streak / along : vec2(1.0, 0.0);
  vec2 offset = corner * reach + dir * sign(dot(corner, dir)) * along * 0.5;
  vAt = corner;
  float twinkle = 0.72 + 0.28 * sin(uClock * mix(0.7, 2.6, hash(id + 0.4)) + 6.3 * deep);
  vec3 tint = mix(vec3(0.55, 0.75, 1.0), vec3(1.0, 0.80, 0.72), hash(id + 0.9));
  vLight = tint * mix(0.16, 1.5, size) * twinkle * mix(1.0, 1.35, uCalm) / (1.0 + 0.75 * along / reach) * smoothstep(0.0, 0.12, aboveWorld(at));
  gl_Position = vec4((at + offset) / uHalf, 0.0, 1.0);
}
