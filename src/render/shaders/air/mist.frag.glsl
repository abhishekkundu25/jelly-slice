// Four kinds of cloud in one picture that repeats without a seam. The sky mixes them, see sky.glsl.
in vec2 vUv;
out vec4 outColor;

float grid(vec2 p, float period) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define AT(o) hash12(mod(i + (o), period) + period * 1.7)
  return mix(mix(AT(vec2(0, 0)), AT(vec2(1, 0)), f.x), mix(AT(vec2(0, 1)), AT(vec2(1, 1)), f.x), f.y);
}

float cloud(vec2 p, float period, bool ridged) {
  float sum = 0.0, part = 0.5;
  for (int i = 0; i < 6; i++) {
    float n = grid(p * period + float(i) * 3.0, period);
    sum += part * (ridged ? 1.0 - abs(2.0 * n - 1.0) : n);
    part *= 0.52;
    period *= 2.0;
  }
  return sum;
}

void main() {
  vec2 bent = vUv + 0.10 * (vec2(cloud(vUv, 3.0, false), cloud(vUv + 0.37, 3.0, false)) - 0.5);
  float ridge = cloud(bent, 4.0, true);
  outColor = vec4(cloud(bent, 3.0, false), ridge * ridge, cloud(bent + 0.5, 5.0, false), cloud(vUv, 14.0, false));
}
