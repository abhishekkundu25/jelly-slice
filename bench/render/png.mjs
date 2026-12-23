import { crc32, deflateSync, inflateSync } from "node:zlib";

/** Pictures here are { width, height, data } with RGB bytes, top row first. */

function chunk(type, body) {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

const paeth = (a, b, c) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

export function encode({ width, height, data }) {
  const stride = 3 * width;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (stride + 1);
    raw[row] = 4;
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const a = x >= 3 ? data[at - 3] : 0, b = y > 0 ? data[at - stride] : 0, c = x >= 3 && y > 0 ? data[at - stride - 3] : 0;
      raw[row + 1 + x] = data[at] - paeth(a, b, c);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Reads only what `encode` writes. */
export function decode(file) {
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20), stride = 3 * width;
  const parts = [];
  for (let at = 8; at < file.length; ) {
    const length = file.readUInt32BE(at);
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(file.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    if (raw[y * (stride + 1)] !== 4) throw new Error("Not a picture of this bench");
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const a = x >= 3 ? data[at - 3] : 0, b = y > 0 ? data[at - stride] : 0, c = x >= 3 && y > 0 ? data[at - stride - 3] : 0;
      data[at] = raw[y * (stride + 1) + 1 + x] + paeth(a, b, c);
    }
  }
  return { width, height, data };
}
