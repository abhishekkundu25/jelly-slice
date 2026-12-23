// The tools, drawn at full size, over the table at half size. A read between four pixels averages them.
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSource;
void main() { outColor = textureLod(uSource, vUv, 0.0); }
