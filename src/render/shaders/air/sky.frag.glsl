in vec2 vUv;
out vec4 outColor;
void main() { outColor = vec4(skyAt(vUv), 0.0); }
