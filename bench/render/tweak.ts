import { showTerms } from "./reuse";

/** Edits of the text of shaders. */
export const sources: ((source: string) => string)[] = [];

/** Leaves out parts of the shader of the jelly, to see what each of them costs. */
const CUTS: Record<string, [string, string]> = {
  noblend: ["if (miss > 0.004 && !hit.table)", "if (false)"],
  nosecond: ["if (inner > 0.04)", "if (false)"],
  nooutside: ["  float t = 0.06;", "  return surroundings(origin, dir, roomBlur);\n  float t = 0.06;"],
  nobubbles: ["  const float CELL = 0.19;", "  return vec4(0.0);\n  const float CELL = 0.19;"],
  nomicro: ["  if (kind == 0 || kind == DROP) {", "  return n;\n  if (kind == 0 || kind == DROP) {"],
  noscatter: ["  vec3 total = m.absorb + m.scatter;", "  return m.scatter * len;\n  vec3 total = m.absorb + m.scatter;"],
  nobeyond: ["  if (hit.solid) {", "  if (true) beyond = vec3(0.2); else if (hit.solid) {"],
  nobisect: ["i < 6; i++) {\n      float middle", "i < 0; i++) {\n      float middle"],
  smallphotons: ["gl_PointSize = 2.0 * texels / uShrink;", "gl_PointSize = 1.0;"],
  shortphotons: ["for (int i = 0; i < 4; i++) {\n    exitPoint", "for (int i = 0; i < 1; i++) {\n    exitPoint"],
  nophotons: ["  if (depth.w < 0.5) return;", "  return;"],
  nosoftshadow: ["  if (penumbra.r == 0.0) return 0.0;", "  return 0.0;"],
  noblur: ["  vec2 t = 0.5 / vec2(textureSize(uPhotons, 0));", "  return textureLod(uPhotons, uv, 0.0).rgb;\n  vec2 t = 0.5 / vec2(textureSize(uPhotons, 0));"],
  notaps: ["  if (abs(own) < 0.0012) {", "  if (true) {"],
  nojelly: ["  if (front.w > 50.0", "  if (true || front.w > 50.0"],
};

/** Changes how the page uses WebGL, to try an idea without touching the renderer. */
export function tweak(ideas: readonly string[]): void {
  const gl = WebGL2RenderingContext.prototype;
  const { shaderSource } = gl;
  gl.shaderSource = function (shader, source) {
    shaderSource.call(this, shader, sources.reduce((text, edit) => edit(text), source));
  };
  for (const [idea, [from, to]] of Object.entries(CUTS))
    if (ideas.includes(idea)) sources.push((source) => source.replace(from, to));
  if (ideas.includes("terms")) showTerms();
  const { bindFramebuffer, drawArrays, clear } = gl;
  let bound: WebGLFramebuffer | null = null, used = false, depth = false;
  const hasDepth = new WeakMap<WebGLFramebuffer, boolean>();
  const { framebufferTexture2D, framebufferRenderbuffer } = gl;
  gl.framebufferTexture2D = function (target, attachment, ...rest) {
    if (attachment === this.DEPTH_ATTACHMENT && bound) hasDepth.set(bound, false);
    framebufferTexture2D.call(this, target, attachment, ...rest);
  };
  gl.framebufferRenderbuffer = function (target, attachment, ...rest) {
    if (bound) hasDepth.set(bound, true);
    framebufferRenderbuffer.call(this, target, attachment, ...rest);
  };
  gl.bindFramebuffer = function (target, framebuffer) {
    if (target !== this.READ_FRAMEBUFFER && framebuffer !== bound) {
      // The depth of a render buffer is never read, so it needs no way back to memory.
      if (ideas.includes("depth") && used && bound && depth) this.invalidateFramebuffer(this.FRAMEBUFFER, [this.DEPTH_ATTACHMENT]);
      used = false;
      bound = framebuffer;
      depth = !!framebuffer && !!hasDepth.get(framebuffer);
    }
    bindFramebuffer.call(this, target, framebuffer);
  };
  gl.clear = function (mask) { used = true; clear.call(this, mask); };
  const { drawElements } = gl;
  gl.drawElements = function (...a) { used = true; drawElements.apply(this, a); };
  gl.drawArrays = function (mode, first, count) {
    // A triangle that covers the whole target needs nothing of what was there.
    if (count === 3 && !used && !this.isEnabled(this.SCISSOR_TEST) && !this.isEnabled(this.BLEND)) {
      if (ideas.includes("clear")) clear.call(this, this.COLOR_BUFFER_BIT);
      if (ideas.includes("invalidate")) this.invalidateFramebuffer(this.FRAMEBUFFER, [bound ? this.COLOR_ATTACHMENT0 : this.COLOR]);
    }
    used = true;
    drawArrays.call(this, mode, first, count);
  };
}
