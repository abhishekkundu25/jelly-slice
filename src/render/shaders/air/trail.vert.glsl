precision highp float;
in vec4 aPlace; // where, and which way is across
in vec2 aAcross; // how wide on which side, and how far from the tip
uniform vec2 uHalf;
uniform float uWidth;
out vec4 vAt; // metres from the middle, how wide it is, how far from the tip, and how far to the end of the glow
// The light around the blade reaches so many times as far as the blade is wide.
const float REACH = 7.0;
void main() {
  float wide = abs(aAcross.x), out2 = uWidth * (REACH * sqrt(wide) + 0.001);
  vAt = vec4(sign(aAcross.x) * out2, wide * uWidth, aAcross.y, sign(aAcross.x));
  gl_Position = vec4((aPlace.xy + aPlace.zw * vAt.x) / uHalf, 0.0, 1.0);
}
