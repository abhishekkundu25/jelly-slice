// Half-size picture with the signed blur radius in alpha.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uOpaqueDepth;
uniform sampler2D uFrontNormal;
uniform vec2 uClip;
uniform float uFocusZ;
uniform float uFocusShift;
uniform float uAperture;

// Radius as a fraction of the image height; z is measured from the focus plane.
float blurAt(vec2 uv) {
  float d = texture(uOpaqueDepth, uv).r * 2.0 - 1.0;
  float z = 2.0 * uClip.x * uClip.y / (uClip.y + uClip.x - d * (uClip.y - uClip.x)) - uFocusZ;
  z = min(z, textureLod(uFrontNormal, uv * uFrame.xy + uFrame.zw, 0.0).w) - uFocusShift;
  float beyond = sign(z) * max(abs(z) - 1.05, 0.0);
  return clamp(uAperture * beyond / max(uFocusZ + uFocusShift + z, 0.5), -0.007, 0.011);
}

void main() {
  // Alpha is 0 where something is drawn over the scene and has to stay sharp.
  vec4 picture = pictureAt(vUv);
  outColor = vec4(picture.rgb, blurAt(vUv) * smoothstep(0.7, 1.0, picture.a));
}
