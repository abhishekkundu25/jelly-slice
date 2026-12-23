// From light to what the screen shows. Jelly is developed where it is shaded, so that no large picture of light is needed.
float film(float x) {
  x = max(x, 0.0);
  float toe = x * x / (x + 0.045);
  return toe < 0.60 ? toe : 0.60 + 0.40 * (1.0 - exp(-(toe - 0.60) / 0.40));
}

// Rolls off the brightest channel and keeps the ratios, then lets only true highlights go white.
vec3 toneMap(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  if (peak <= 0.0) return vec3(0.0);
  vec3 kept = c * (film(peak) / peak), each = vec3(film(c.r), film(c.g), film(c.b));
  float white = 1.0 - 1.0 / (1.0 + 0.12 * max(peak - 1.0, 0.0));
  return mix(mix(kept, each, 0.35), vec3(film(peak)), white);
}

vec3 encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

// The alpha is the brightness, for the smoothing of edges.
vec4 developed(vec3 light) {
  vec3 c = encode(clamp(toneMap(light * 1.2), 0.0, 1.0));
  return vec4(c + grain(gl_FragCoord.xy), luminance(c));
}
