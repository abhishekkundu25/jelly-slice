in vec3 vNormal;
in vec3 vWorld;
in float vGap;
in vec3 vRest;
flat in int vFlavour;
flat in int vCore;
out vec4 outColor;
uniform vec3 uEye;
uniform vec3 uToKey;
uniform sampler2D uLightDepth;
void main() {
  if (vGap < 0.004) discard;
  vec3 eye = vec3(uEye.x, -uEye.y, uEye.z);
  vec3 view = normalize(vWorld - eye);
  vec3 n = normalize(vNormal);
  float cosView = clamp(-dot(n, view), 0.0, 1.0);
  vec3 depth = max(texture(uLightDepth, regionUv(vWorld.xz - uToKey.xz / uToKey.y * vWorld.y)).rgb, 0.0);
  Dye dye = dyeAt(vFlavour, vRest, 0.04);
  if (vCore >= 0) {
    int liquid = LIQUID(vCore);
    float share = 0.6 * FULLNESS(vCore) * smoothstep(0.2, 0.9, cosView);
    dye = Dye(mix(dye.absorb, uAbsorb[liquid], share), mix(dye.scatter, uScatter[liquid], share));
  }
  vec3 body = exp(-dye.absorb * (0.25 + 0.9 * cosView)) * 0.42;
  body += 0.35 * exp(-depth * 0.8) * dye.scatter / (dye.scatter + 0.6);
  float f = 0.023 + 0.977 * pow(1.0 - cosView, 5.0);
  vec3 color = mix(body, min(textureLod(uEnvironment, reflect(view, n), 2.0).rgb, vec3(12.0)), f);
  outColor = vec4(color, 1.0) * exp(-1.4 * vWorld.y);
}
