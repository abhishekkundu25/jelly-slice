in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
uniform vec4 uSourceFrame; // from a place on screen to the same in uSource: scale and shift
uniform sampler2D uSoft;
uniform sampler2D uBloom;
uniform sampler2D uWideBloom; // all but the finest level
uniform float uBloomGain; // makes up for levels that are left out
uniform float uAspect;
uniform float uPower; // of the time stone

float film(float x) {
  x = max(x, 0.0);
  float toe = x * x / (x + 0.06);
  return toe < 0.56 ? toe : 0.56 + 0.44 * (1.0 - exp(-(toe - 0.56) / 0.44));
}

// Rolls off the brightest channel and keeps the ratios, then lets only true highlights go white.
vec3 toneMap(vec3 c) {
  float peak = max(c.r, max(c.g, c.b));
  if (peak <= 0.0) return vec3(0.0);
  vec3 hueKept = c * (film(peak) / peak);
  vec3 perChannel = vec3(film(c.r), film(c.g), film(c.b));
  vec3 mapped = mix(hueKept, perChannel, 0.45);
  float white = 1.0 - 1.0 / (1.0 + 0.10 * max(peak - 1.0, 0.0));
  return mix(mapped, vec3(film(peak)), white);
}

vec3 encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec3 sharp = texture(uSource, vUv * uSourceFrame.xy + uSourceFrame.zw).rgb;
  vec4 soft = texture(uSoft, vUv);
  vec3 c = mix(sharp, soft.rgb, smoothstep(0.0012, 0.0032, soft.a));
  c = mix(c, (texture(uBloom, vUv).rgb + texture(uWideBloom, vUv).rgb) * uBloomGain, 0.03);
  vec2 q = (vUv - 0.5) * vec2(min(uAspect, 1.5), 1.0);
  c *= 1.0 - 0.32 * smoothstep(0.1, 0.95, dot(q, q));
  if (uPower > 0.0) {
    // Everything but the light itself sinks into emerald shade.
    float light = luminance(c);
    vec3 emerald = light * vec3(0.36, 1.06, 0.62);
    float peak = max(c.r, max(c.g, c.b));
    float hue = (peak - min(c.r, min(c.g, c.b))) / max(peak, 1e-3);
    c = mix(c, emerald, mix(0.42, 0.08, hue) * uPower * (1.0 - smoothstep(1.5, 4.0, light)));
    c *= mix(1.0, 0.78 - 0.55 * smoothstep(0.12, 0.6, dot(q, q)), uPower);
  }
  vec3 mapped = encode(clamp(toneMap(c * 1.13), 0.0, 1.0));
  outColor = vec4(mapped, luminance(mapped));
}
