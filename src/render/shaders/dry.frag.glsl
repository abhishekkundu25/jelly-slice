// The moist film creeps outward a little and dries at a steady rate. Puddles are drawn
// into it anew each time, for whatever sees the table only through jelly. Their depth counts on from 1.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uFilm;
uniform float uCreep;
uniform float uDried;
uniform sampler2D uPool;
uniform sampler2D uPoolDye;
uniform vec4 uPoolFrame;
uniform float uPoolTop; // 0 without any

const float WET_HALF = 7.5, FILM_COLOUR = 0.22; // as in table.glsl

vec4 filmOnly(vec2 uv) {
  vec4 film = textureLod(uFilm, uv, 0.0);
  return vec4(film.rgb, min(film.w, 1.0));
}

void main() {
  vec2 t = 1.5 / vec2(textureSize(uFilm, 0));
  vec4 film = filmOnly(vUv);
  vec4 around = 0.25 * (
    filmOnly(vUv + vec2(t.x, 0.0)) + filmOnly(vUv - vec2(t.x, 0.0)) +
    filmOnly(vUv + vec2(0.0, t.y)) + filmOnly(vUv - vec2(0.0, t.y)));
  film = mix(film, around, uCreep);
  outColor = film * max(1.0 - uDried / max(film.w, 1e-4), 0.0);
  if (uPoolTop == 0.0) return;
  vec2 at = ((vUv * 2.0 - 1.0) * WET_HALF - uPoolFrame.xy) * uPoolFrame.zw;
  float height = at == clamp(at, 0.0, 1.0) ? heightOf(textureLod(uPool, at, 0.0).x) : 0.0;
  // Light goes down through it and up again.
  if (height > 0.0) outColor = vec4(FILM_COLOUR * textureLod(uPoolDye, at, 0.0).rgb, 1.0 + steeped(height) + steeped(1.4 * height));
}
