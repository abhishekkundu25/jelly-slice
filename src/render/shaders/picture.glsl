// The finished picture at full size exists only in a window around the jelly and the tools. Everywhere else
// it would be an enlarged copy of the half-size scene behind them, so that is read instead.
uniform sampler2D uSource;
uniform sampler2D uBehind;
uniform vec4 uFrame; // from a place on screen to the same in uSource: scale and shift
uniform vec4 uWindow; // lowest and highest corner, a few pixels inside the real one

vec4 pictureAt(vec2 uv) {
  bool inside = all(greaterThan(uv, uWindow.xy)) && all(lessThan(uv, uWindow.zw));
  return inside ? textureLod(uSource, uv * uFrame.xy + uFrame.zw, 0.0) : textureLod(uBehind, uv, 0.0);
}
