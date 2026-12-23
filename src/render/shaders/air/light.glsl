// What shines on the jelly in the sky.
uniform samplerCube uEnvironment;
uniform vec3 uToKey;
uniform vec3 uRoom; // the mood of the round, as a colour of all that is mirrored
uniform vec3 uGlowAt[LAMPS]; // small lights: the tip of the blade and the last cuts
uniform vec3 uGlow[LAMPS];
uniform bool uGlowing;

const vec3 KEY = vec3(4.6, 4.2, 3.9);

vec3 mirrored(vec3 dir, float lod) { return textureLod(uEnvironment, dir, lod).rgb * uRoom; }

vec3 lampsAt(vec3 p) {
  vec3 sum = vec3(0.0);
  if (uGlowing)
    for (int i = 0; i < LAMPS; i++) {
      vec3 to = uGlowAt[i] - p;
      sum += uGlow[i] / (dot(to, to) + 0.22);
    }
  return sum;
}
