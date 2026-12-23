// Deep space as the mood of the round has it. Always darker than jelly.
uniform sampler2D uMist;
uniform vec2 uHalf; // of the picture, in metres
uniform vec2 uDrift; // how far the eye has moved, and with it what is far away
uniform float uClock;
uniform float uHeat; // 0 to 1
uniform float uCalm; // 1 while nothing weighs anything
uniform float uBang; // 1 when gravity comes back, then less
uniform vec3 uLit; // light that the last cut has thrown into the mist

// How high a place of the picture is above the world from which jellies are tossed, in heights. Weightless, it sinks away.
float aboveWorld(vec2 at) {
  const float RADIUS = 3.4;
  vec2 p = at / uHalf.y - vec2(0.12 * uDrift.x / uHalf.y, 0.03 * uDrift.y - 0.80 - 0.75 * uCalm + 0.05 * uBang);
  return length(p + vec2(0.0, RADIUS)) - RADIUS;
}

vec3 skyAt(vec2 uv) {
  vec2 p = (uv * 2.0 - 1.0) * uHalf / 9.0;
  // Weightless, the world opens: everything far is farther away.
  p *= mix(1.0, 0.72, uCalm);
  float still = uClock * 0.004;
  vec4 far = texture(uMist, p * 0.42 + uDrift * 0.010 + vec2(still, 0.31));
  vec4 near = texture(uMist, p * 0.78 + uDrift * 0.026 + vec2(-0.6 * still, 0.12 + 0.5 * still) + 0.10 * (far.rb - 0.5));
  float high = uv.y, band = p.y * 0.95 + p.x * 0.42 - 0.12 + 0.9 * (far.r - 0.5);
  float river = exp(-5.5 * band * band);
  float veil = smoothstep(0.30, 0.85, near.r) , threads = smoothstep(0.20, 0.85, near.g);

  vec3 low = mix(vec3(0.0035, 0.0045, 0.020), vec3(0.010, 0.060, 0.120), uCalm);
  vec3 top = mix(vec3(0.013, 0.011, 0.050), vec3(0.014, 0.130, 0.170), uCalm);
  vec3 color = mix(low, top, smoothstep(0.0, 1.0, high));
  vec3 cold = mix(vec3(0.020, 0.058, 0.210), vec3(0.020, 0.360, 0.400), uCalm);
  vec3 warm = mix(vec3(0.120, 0.030, 0.200), vec3(0.300, 0.130, 0.480), uCalm);
  color += river * (0.25 + 0.75 * veil) * mix(cold, warm, smoothstep(0.32, 0.66, far.b)) * 0.60;
  color += river * threads * mix(vec3(0.05, 0.10, 0.30), vec3(0.16, 0.62, 0.60), uCalm) * 0.45;
  color += veil * far.a * cold * 0.22;
  // The light behind everything, where the key comes from.
  vec2 lamp = (uv - vec2(0.36, 0.98)) * vec2(uHalf.x / uHalf.y, 1.0);
  color += exp(-3.2 * dot(lamp, lamp)) * mix(vec3(0.040, 0.044, 0.120), vec3(0.060, 0.150, 0.180), uCalm) * (0.6 + 0.8 * veil);
  color += uLit * (0.35 + 0.9 * veil);
  color += uBang * vec3(0.10, 0.12, 0.26) * (0.4 + threads);
  vec2 q = uv - 0.5;
  color *= 0.46 * (1.0 - 0.75 * smoothstep(0.12, 0.62, dot(q, q)));

  // The hotter the round, the more the world below smoulders.
  float over = aboveWorld((uv * 2.0 - 1.0) * uHalf), hot = uHeat * (1.0 - uCalm), side = 0.45 + 0.55 * exp(-2.2 * pow(uv.x - 0.40, 2.0) / 0.12);
  vec3 air = mix(vec3(0.055, 0.105, 0.42), vec3(0.42, 0.055, 0.16), hot);
  float sky = max(over, 0.0), out2 = smoothstep(-0.005, 0.005, over);
  color *= out2;
  color += side * out2 * air * (0.34 * exp(-sky * 7.0) * (0.55 + 0.9 * near.r) + 1.5 * (1.0 + 3.0 * uBang) * exp(-sky * 70.0));
  color += (1.0 - out2) * (air * side * (0.9 * exp(min(over, 0.0) * 60.0) + 0.05 * exp(min(over, 0.0) * 9.0) * (0.3 + threads)) + vec3(0.0010, 0.0012, 0.004));
  return color;
}
