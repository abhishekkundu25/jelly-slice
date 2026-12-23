in vec2 vUv;
out vec4 outColor;
uniform samplerCube uEnvironment;
uniform vec3 uForward;
uniform vec3 uRayX;
uniform vec3 uRayY;
void main() {
  vec3 ray = normalize(uForward + uRayX * (vUv.x * 2.0 - 1.0) + uRayY * (vUv.y * 2.0 - 1.0));
  outColor = vec4(min(textureLod(uEnvironment, ray, 4.0).rgb, vec3(4.0)), 1.0);
}
