in vec2 vUv;
out vec4 outColor;

float lattice(vec2 i, float period, float seed) {
  return hash12(mod(i, period) + seed * 17.13);
}

float tileNoise(vec2 uv, float period, float seed) {
  vec2 p = uv * period;
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(lattice(i, period, seed), lattice(i + vec2(1, 0), period, seed), f.x),
    mix(lattice(i + vec2(0, 1), period, seed), lattice(i + vec2(1, 1), period, seed), f.x), f.y);
}

float fbm(vec2 uv, float period, float seed, int octaves) {
  float sum = 0.0, amplitude = 0.5, total = 0.0;
  for (int i = 0; i < octaves; i++) {
    sum += amplitude * tileNoise(uv, period, seed + float(i));
    total += amplitude;
    period *= 2.0;
    amplitude *= 0.55;
  }
  return sum / total;
}

float vein(vec2 uv, float period, float seed, float width) {
  vec2 warp = vec2(fbm(uv, 4.0, seed + 5.0, 6), fbm(uv, 4.0, seed + 9.0, 6)) - 0.5;
  float n = fbm(uv + warp * 0.16, period, seed, 4) - 0.5;
  return exp(-abs(n) / width);
}

void main() {
  vec2 uv = vUv;
  float cloud = fbm(uv, 3.0, 1.0, 7);
  float grain = fbm(uv, 160.0, 21.0, 3);
  float speck = smoothstep(0.80, 0.93, tileNoise(uv, 330.0, 31.0));
  float fade = smoothstep(0.35, 0.7, fbm(uv, 3.0, 41.0, 4));
  float veins = vein(uv, 3.0, 51.0, 0.012) * fade + 0.5 * vein(uv, 5.0, 61.0, 0.007) * (1.0 - fade);

  vec3 albedo = mix(vec3(0.70, 0.665, 0.61), vec3(0.88, 0.86, 0.825), smoothstep(0.25, 0.75, cloud));
  albedo *= 0.965 + 0.07 * grain;
  albedo = mix(albedo, vec3(0.50, 0.45, 0.39), 0.5 * veins);
  albedo = mix(albedo, vec3(0.52, 0.47, 0.41), 0.16 * speck);
  outColor = vec4(albedo, clamp(0.5 + (grain - 0.5) * 0.8 + 0.25 * veins, 0.0, 1.0));
}
