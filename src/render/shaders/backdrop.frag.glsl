in vec2 vUv;
out vec4 outColor;
uniform samplerCube uEnvironment;
uniform vec3 uForward;
uniform vec3 uRayX;
uniform vec3 uRayY;
void main() {
#ifdef AIRBORNE
  outColor = vec4(mix(vec3(0.006, 0.007, 0.018), vec3(0.02, 0.014, 0.045), vUv.y), 1.0);
#else
  vec3 ray = normalize(uForward + uRayX * (vUv.x * 2.0 - 1.0) + uRayY * (vUv.y * 2.0 - 1.0));
  outColor = vec4(min(textureLod(uEnvironment, ray, 4.0).rgb, vec3(4.0)), 1.0);
#endif
}
