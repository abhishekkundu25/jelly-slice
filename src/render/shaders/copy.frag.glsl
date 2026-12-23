in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() { outColor = vec4(min(texture(uSource, vUv).rgb, vec3(40.0)), 1.0); }
