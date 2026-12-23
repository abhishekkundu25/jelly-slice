/** Times every pass of a frame on the GPU by wrapping WebGL, so that the renderer needs no code for it. */

export interface PassTime {
  name: string;
  /** Milliseconds. */
  time: number;
  draws: number;
  width: number;
  height: number;
}

interface Segment {
  shaders: Set<string>;
  query: WebGLQuery;
  draws: number;
  size: [number, number];
}

const names = new Map<string, string>();
/** Shader sources by file name. A program is recognised by the text of its fragment shader. */
const files: [string, string][] = Object.entries(
  import.meta.glob<string>("../../src/render/shaders/*.frag.glsl", { query: "?raw", import: "default", eager: true }),
).map(([path, text]) => [path.split("/").at(-1)!.replace(".frag.glsl", ""), text.trim()]);

const programs = new WeakMap<WebGLProgram, string>();
const fragments = new WeakMap<WebGLShader, string>();
let current = "?";
let segments: Segment[] | null = null;
let context: WebGL2RenderingContext;
let meter: WebGLFramebuffer | null = null;
let bind: WebGL2RenderingContext["bindFramebuffer"];
let timer: { TIME_ELAPSED_EXT: number };

function nameOf(source: string): string {
  const known = names.get(source);
  if (known) return known;
  const body = source.trim();
  const name = files.find(([, text]) => body.endsWith(text))?.[0] ?? (body.includes("STANDARD") || body.includes("PHYSICAL") ? "tools" : guess(body));
  names.set(source, name);
  return name;
}

/** The shaders of another version differ in text, but keep their most telling uniforms. */
function guess(body: string): string {
  const signs: [string, string][] = [
    ["uFrontRest;", "jelly"], ["uMirrorSoft;", "table"], ["uPhotons;", "keymap"], ["uSoftGrid", "photon"], ["uAperture;", "focus"], ["uBloomGain;", "grade"],
  ];
  return signs.find(([sign]) => body.includes(sign))?.[1] ?? `other ${names.size}`;
}

export function install(): void {
  const gl = WebGL2RenderingContext.prototype;
  const { shaderSource, attachShader, useProgram, bindFramebuffer, drawArrays, drawElements, drawArraysInstanced, drawElementsInstanced, clear, viewport } = gl;
  bind = bindFramebuffer;
  let bound: WebGLFramebuffer | null = null;
  gl.shaderSource = function (shader, source) {
    if (this.getShaderParameter(shader, this.SHADER_TYPE) === this.FRAGMENT_SHADER) fragments.set(shader, source);
    shaderSource.call(this, shader, source);
  };
  gl.attachShader = function (program, shader) {
    const source = fragments.get(shader);
    if (source) programs.set(program, nameOf(source));
    attachShader.call(this, program, shader);
  };
  gl.useProgram = function (program) {
    current = (program && programs.get(program)) ?? "?";
    useProgram.call(this, program);
  };
  gl.bindFramebuffer = function (target, framebuffer) {
    if (segments && target !== this.READ_FRAMEBUFFER && framebuffer !== bound) next();
    if (target !== this.READ_FRAMEBUFFER) bound = framebuffer;
    bindFramebuffer.call(this, target, framebuffer);
  };
  const touch = (shader: string | null) => {
    if (!segments) return;
    const last = segments.at(-1)!;
    if (shader) last.shaders.add(shader), last.draws++;
  };
  gl.viewport = function (x, y, w, h) {
    if (segments) segments.at(-1)!.size = [w, h];
    viewport.call(this, x, y, w, h);
  };
  gl.clear = function (mask) { touch(null); clear.call(this, mask); };
  gl.drawArrays = function (...a) { touch(current); drawArrays.apply(this, a); };
  gl.drawElements = function (...a) { touch(current); drawElements.apply(this, a); };
  gl.drawArraysInstanced = function (...a) { touch(current); drawArraysInstanced.apply(this, a); };
  gl.drawElementsInstanced = function (...a) { touch(current); drawElementsInstanced.apply(this, a); };
}

/**
 * Waits for the GPU. Without this, passes overlap: the vertex work of all passes comes first, so every
 * query would also count the pixels of the passes before it.
 */
function settle(): void {
  const gl = context;
  if (!meter) {
    meter = gl.createFramebuffer()!;
    const texture = gl.createTexture();
    const before = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1, 1);
    gl.bindTexture(gl.TEXTURE_2D, before);
    bind.call(gl, gl.FRAMEBUFFER, meter);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  }
  bind.call(gl, gl.FRAMEBUFFER, meter);
  // Only a target that was written to makes readPixels wait.
  gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}

function next(): void {
  const list = segments!;
  if (list.length > 0) context.endQuery(timer.TIME_ELAPSED_EXT);
  settle();
  const query = context.createQuery()!;
  context.beginQuery(timer.TIME_ELAPSED_EXT, query);
  list.push({ shaders: new Set(), query, draws: 0, size: [0, 0] });
}

export function timerOf(gl: WebGL2RenderingContext): { TIME_ELAPSED_EXT: number } {
  const found = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!found) throw new Error("No timer queries here");
  return found;
}

export async function resultOf(gl: WebGL2RenderingContext, query: WebGLQuery): Promise<number> {
  while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await new Promise((done) => setTimeout(done, 1));
  const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
  gl.deleteQuery(query);
  return ms;
}

/** Draws one frame with a query around every change of render target. */
export async function timePasses(gl: WebGL2RenderingContext, draw: () => void): Promise<PassTime[]> {
  context = gl;
  timer = timerOf(gl);
  segments = [];
  next();
  bind.call(gl, gl.FRAMEBUFFER, null);
  draw();
  gl.endQuery(timer.TIME_ELAPSED_EXT);
  const done = segments;
  segments = null;
  const list: PassTime[] = [];
  for (const { shaders, query, draws, size } of done) {
    const time = await resultOf(gl, query);
    if (draws > 0) list.push({ name: [...shaders].join("+"), time, draws, width: size[0], height: size[1] });
  }
  return list;
}

/** From now on every call of WebGL that takes longer than `least` milliseconds is written into the list. */
export function watchCalls(least: number): string[] {
  const slow: string[] = [];
  const gl = WebGL2RenderingContext.prototype as unknown as Record<string, unknown>;
  for (const name of Object.getOwnPropertyNames(gl)) {
    const { value } = Object.getOwnPropertyDescriptor(gl, name)!;
    if (typeof value !== "function" || name === "constructor") continue;
    gl[name] = function (this: unknown, ...args: unknown[]) {
      const start = performance.now();
      const result = value.apply(this, args);
      const time = performance.now() - start;
      if (time > least) slow.push(`${name} ${time.toFixed(1)}`);
      return result;
    };
  }
  // Setting a size of the canvas is no call, but it gives the picture new memory.
  for (const name of ["width", "height"] as const) {
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, name)!;
    Object.defineProperty(HTMLCanvasElement.prototype, name, {
      get,
      set(value: number) {
        const start = performance.now();
        set!.call(this, value);
        const time = performance.now() - start;
        if (time > least) slow.push(`canvas.${name} ${time.toFixed(1)}`);
      },
    });
  }
  return slow;
}
