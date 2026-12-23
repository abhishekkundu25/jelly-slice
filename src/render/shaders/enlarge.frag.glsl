// The surroundings of the jelly, which are graded at half size.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() { outColor = vec4(textureLod(uSource, vUv, 0.0).rgb + grain(gl_FragCoord.xy), 1.0); }
