/** How far two pictures of the same size are apart. Differences are in steps of 1/255. */
export function compare(a, b) {
  if (a.width !== b.width || a.height !== b.height) throw new Error(`Sizes differ: ${a.width}x${a.height} and ${b.width}x${b.height}`);
  const { width, height } = a;
  let sum = 0, largest = 0, over = 0, isolated = 0;
  const far = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(a.data[3 * i + c] - b.data[3 * i + c]);
      sum += d;
      if (d > worst) worst = d;
    }
    if (worst > largest) largest = worst;
    if (worst > 2) (far[i] = 1), over++;
  }
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!far[i]) continue;
      let near = 0;
      for (const o of [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1]) near += far[i + o];
      if (near <= 2) isolated++;
    }
  return { largest, mean: sum / (3 * width * height), over: over / (width * height), isolated: isolated / Math.max(1, over), ...ssim(a, b) };
}

const SPOT = 72;

/** Compares one frame of a sequence. `last` holds both pictures of the frame before. */
export function compareMoving(a, b, last) {
  const { width, height } = a;
  const across = Math.ceil(width / SPOT);
  const spots = new Uint32Array(across * Math.ceil(height / SPOT));
  let over = 0, largest = 0, flicker = 0;
  for (let i = 0; i < width * height; i++) {
    let worst = 0, change = 0;
    for (let c = 3 * i; c < 3 * i + 3; c++) {
      const d = b.data[c] - a.data[c];
      worst = Math.max(worst, Math.abs(d));
      if (last) change = Math.max(change, Math.abs(d - last[1].data[c] + last[0].data[c]));
    }
    largest = Math.max(largest, worst);
    if (change > 2) flicker++;
    if (worst > 2) over++, spots[Math.floor(Math.floor(i / width) / SPOT) * across + Math.floor((i % width) / SPOT)]++;
  }
  const pixels = width * height;
  return { over: over / pixels, largest, flicker: flicker / pixels, dense: Math.max(...spots) / SPOT ** 2 };
}

/** Structural similarity of the brightness in 8x8 windows: the mean, and the value that 1 in 1000 windows stay below. */
function ssim(a, b) {
  const { width, height } = a;
  const luma = ({ data }, i) => 0.2126 * data[3 * i] + 0.7152 * data[3 * i + 1] + 0.0722 * data[3 * i + 2];
  const C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2;
  const values = [];
  for (let y = 0; y + 8 <= height; y += 4)
    for (let x = 0; x + 8 <= width; x += 4) {
      let ma = 0, mb = 0, aa = 0, bb = 0, ab = 0;
      for (let j = 0; j < 8; j++)
        for (let i = 0; i < 8; i++) {
          const at = (y + j) * width + x + i;
          const p = luma(a, at), q = luma(b, at);
          ma += p; mb += q; aa += p * p; bb += q * q; ab += p * q;
        }
      ma /= 64; mb /= 64;
      const va = aa / 64 - ma * ma, vb = bb / 64 - mb * mb, cov = ab / 64 - ma * mb;
      values.push(((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2)));
    }
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  values.sort((p, q) => p - q);
  return { ssim: mean, ssimLow: values[Math.floor(values.length / 1000)] };
}

/** The difference made visible: grey is equal, each step of 1/255 counts `gain` times. */
export function difference(a, b, gain = 16) {
  const data = new Uint8Array(a.data.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, 128 + gain * (b.data[i] - a.data[i])));
  return { width: a.width, height: a.height, data };
}

/** Cuts out a rectangle and enlarges every pixel. */
export function crop({ width, data }, x, y, w, h, scale = 1) {
  const out = new Uint8Array(3 * w * h * scale * scale);
  for (let j = 0; j < h * scale; j++)
    for (let i = 0; i < w * scale; i++) {
      const from = 3 * ((y + Math.floor(j / scale)) * width + x + Math.floor(i / scale));
      out.set(data.subarray(from, from + 3), 3 * (j * w * scale + i));
    }
  return { width: w * scale, height: h * scale, data: out };
}
