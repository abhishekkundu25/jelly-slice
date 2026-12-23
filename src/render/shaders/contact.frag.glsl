in float vHeight;
flat in int vFlavour;
out vec4 outColor;
in vec3 vRest;
void main() {
  float wet = 1.0 - smoothstep(0.012, 0.03, vHeight);
  if (wet <= 0.0) discard;
  outColor = vec4(clamp(dyeAt(vFlavour, vRest, 0.04).absorb * 0.22, 0.0, 1.0) * wet, wet);
}
