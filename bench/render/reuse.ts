/**
 * How much of what a pixel of jelly shows could be taken from the last frame, if it were moved along with the jelly
 * without any error? Compares the terms of the shader at the same spot of the skin in two frames.
 */
import { sources } from "./tweak";

/** Total, second bounce, all that lies beyond and scattered light, each as it reaches the picture, green only. */
const TERMS = `
  if (textureSize(uFrontNormal, 0).x > 2000) {
    float keep = 1.0 - reflectance;
    outColor = vec4(outColor.g, keep * through.g * gSecond, keep * through.g * beyond.g, keep * scattered.g);
  }
}`;

export function showTerms(): void {
  sources.push((source) => {
    if (!source.includes("Shades one layer of jelly")) return source;
    const end = source.lastIndexOf("}");
    return source.slice(0, end).replace("void main() {", "float gSecond = 0.0;\nvoid main() {")
      .replace("beyond += inner * (far", "gSecond = inner * (far.g * lost.g + scatterAlong(hit.point, bounced, second.distance, medium, 2, jitter).g);\n      beyond += inner * (far") + TERMS;
  });
}

interface Frame { width: number; height: number; terms: Float32Array; rest: Float32Array }

/** Reads the terms and the rest positions of the front layer after a frame. */
export function reader(gl: WebGL2RenderingContext): (draw: () => void) => Frame {
  return (draw) => {
    const found: Partial<Frame> = {};
    const { bindFramebuffer } = gl;
    let area = [0, 0, 0, 0], bound: WebGLFramebuffer | null = null, surfaces = 0;
    const read = (attachment: number) => {
      const [, , w, h] = area as [number, number, number, number];
      gl.readBuffer(attachment);
      const data = new Float32Array(4 * w * h);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, data);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      found.width = w;
      found.height = h;
      return data;
    };
    const isJelly = () => !!gl.getUniformLocation(gl.getParameter(gl.CURRENT_PROGRAM), "uNextFront");
    const isFirst = () => !!gl.getAttribLocation && gl.getAttribLocation(gl.getParameter(gl.CURRENT_PROGRAM), "gap") >= 0 && gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) !== gl.NONE;
    gl.bindFramebuffer = function (target: number, framebuffer: WebGLFramebuffer | null) {
      if (target !== gl.READ_FRAMEBUFFER && framebuffer !== bound) {
        if (bound) {
          area = [...gl.getParameter(gl.VIEWPORT)];
          if (area[2]! > 2000 && isFirst() && surfaces++ === 0) found.rest = read(gl.COLOR_ATTACHMENT1);
          else if (area[2]! > 2000 && isJelly()) found.terms = read(gl.COLOR_ATTACHMENT0);
        }
        bound = framebuffer;
      }
      bindFramebuffer.call(gl, target, framebuffer);
    };
    draw();
    delete (gl as Partial<WebGL2RenderingContext>).bindFramebuffer;
    return found as Frame;
  };
}

const film = (x: number) => { x = Math.max(x, 0); const toe = (x * x) / (x + 0.06); return toe < 0.56 ? toe : 0.56 + 0.44 * (1 - Math.exp(-(toe - 0.56) / 0.44)); };
const shown = (x: number) => { const y = Math.min(film(1.13 * x), 1); return 255 * (y < 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055); };

/** Shares of the pixels of jelly that would be more than 2/255 off with the terms of the frame before. */
export function compareFrames(now: Frame, before: Frame) {
  const { width: w, height: h } = now;
  const names = ["total", "second bounce", "beyond", "scattered"];
  const over = [0, 0, 0, 0], sum = [0, 0, 0, 0];
  let jelly = 0, lost = 0, moved = 0;
  const at = (x: number, y: number) => 4 * (Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x)));
  for (let y = 4; y < h - 4; y += 3) {
    let gx = 0, gy = 0;
    for (let x = 4; x < w - 4; x += 3) {
      const i = at(x, y);
      if (now.rest[i + 3]! > 50) { gx = gy = 0; continue; }
      jelly++;
      // Newton on the screen until the old frame shows the same spot of the skin.
      let px = x + gx, py = y + gy, good = false;
      for (let n = 0; n < 30; n++) {
        const X = Math.round(px), Y = Math.round(py);
        const o = at(X, Y), r = at(X + 1, Y), u = at(X, Y + 1);
        if (before.rest[o + 3]! > 50) break;
        const d = [0, 1, 2].map((c) => now.rest[i + c]! - before.rest[o + c]!);
        const a = [0, 1, 2].map((c) => before.rest[r + c]! - before.rest[o + c]!), b = [0, 1, 2].map((c) => before.rest[u + c]! - before.rest[o + c]!);
        const dot = (p: number[], q: number[]) => p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!;
        const aa = dot(a, a), bb = dot(b, b), ab = dot(a, b), ad = dot(a, d), bd = dot(b, d), det = aa * bb - ab * ab;
        if (!(det > 1e-16)) break;
        const sx = (bb * ad - ab * bd) / det, sy = (aa * bd - ab * ad) / det;
        px = X + Math.max(-40, Math.min(40, sx));
        py = Y + Math.max(-40, Math.min(40, sy));
        if (Math.abs(sx) < 0.75 && Math.abs(sy) < 0.75) { good = true; break; }
      }
      if (!good) { lost++; continue; }
      gx = px - x; gy = py - y;
      moved += Math.hypot(gx, gy);
      // Blend of four texels.
      const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
      const total = now.terms[i]!;
      for (let t = 0; t < 4; t++) {
        const v = (X: number, Y: number) => before.terms[at(X, Y) + t]!;
        const old = (v(x0, y0) * (1 - fx) + v(x0 + 1, y0) * fx) * (1 - fy) + (v(x0, y0 + 1) * (1 - fx) + v(x0 + 1, y0 + 1) * fx) * fy;
        const e = Math.abs(shown(total) - shown(total - now.terms[i + t]! + old));
        sum[t] = sum[t]! + e;
        if (e > 2) over[t] = over[t]! + 1;
      }
    }
  }
  const found = jelly - lost;
  return { jellyShareOfScreen: (9 * jelly) / (w * h), notInTheLastFrame: lost / jelly, movedPixels: moved / found, ...Object.fromEntries(names.flatMap((name, t) => [[`${name}: over 2`, over[t]! / found], [`${name}: mean`, sum[t]! / found]])) };
}

/**
 * What if only every other pixel were shaded, like the black squares of a chessboard, and the rest took the mean of
 * their four neighbours where these agree? For several limits on how far the neighbours may differ: the share of the
 * white squares that would be spared, and how many of them would be more than 2/255 off, as a part of the screen.
 */
export function compareNeighbours({ width: w, height: h, terms, rest }: Frame) {
  const limits = [1, 2, 3, 5, 8];
  const spared = limits.map(() => 0), wrong = limits.map(() => 0);
  let white = 0;
  for (let y = 1; y < h - 1; y++)
    for (let x = 1 + (y & 1); x < w - 1; x += 2) {
      const i = 4 * (y * w + x);
      if (rest[i + 3]! > 50) continue;
      white++;
      const near = [i - 4, i + 4, i - 4 * w, i + 4 * w];
      if (near.some((n) => rest[n + 3] !== rest[i + 3])) continue;
      const values = near.map((n) => shown(terms[n]!));
      const spread = Math.max(...values) - Math.min(...values);
      const off = Math.abs(shown(terms[i]!) - (values[0]! + values[1]! + values[2]! + values[3]!) / 4) > 2;
      limits.forEach((limit, k) => {
        if (spread > limit) return;
        spared[k]!++;
        if (off) wrong[k]!++;
      });
    }
  return Object.fromEntries(limits.flatMap((limit, k) => [[`${limit}: spared`, spared[k]! / white], [`${limit}: wrong`, wrong[k]! / (w * h)]]));
}
