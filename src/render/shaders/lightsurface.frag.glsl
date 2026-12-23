in float vHeight;
in vec3 vNormal;
out vec4 outColor;
void main() {
  outColor = vec4(normalize(vNormal), vHeight);
}
