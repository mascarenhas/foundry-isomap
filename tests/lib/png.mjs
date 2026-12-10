// A small PNG reader for screenshots (8-bit RGB or RGBA, not interlaced), and pixel statistics.
import zlib from "node:zlib";

export function decode(buffer) {
  let offset = 8;
  let width = 0, height = 0, channels = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error("unsupported PNG");
      channels = { 2: 3, 6: 4 }[data[9]];
      if (!channels) throw new Error(`unsupported PNG color type ${data[9]}`);
    } else if (type === "IDAT") idat.push(data);
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        predictor = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      line[i] = (line[i] + predictor) & 255;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      pixels[o] = line[x * channels];
      pixels[o + 1] = line[x * channels + 1];
      pixels[o + 2] = line[x * channels + 2];
      pixels[o + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    previous = line;
  }
  return { width, height, pixels };
}

/** The [r, g, b] of pixel (x, y). */
export function at(image, x, y) {
  const o = (Math.round(y) * image.width + Math.round(x)) * 4;
  return [image.pixels[o], image.pixels[o + 1], image.pixels[o + 2]];
}

/** The mean [r, g, b] of the square of `radius` pixels around (x, y). */
export function mean(image, x, y, radius = 3) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = -radius; j <= radius; j++) {
    for (let i = -radius; i <= radius; i++) {
      const px = Math.round(x) + i, py = Math.round(y) + j;
      if (px < 0 || py < 0 || px >= image.width || py >= image.height) continue;
      const c = at(image, px, py);
      sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2];
      n++;
    }
  }
  return sum.map(v => v / n);
}

export function luma([r, g, b]) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** How many pixels of rectangle (x0, y0)-(x1, y1) satisfy `test([r, g, b])`. */
export function count(image, x0, y0, x1, y1, test) {
  let n = 0;
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(image.height, Math.round(y1)); y++) {
    for (let x = Math.max(0, Math.round(x0)); x < Math.min(image.width, Math.round(x1)); x++) {
      if (test(at(image, x, y))) n++;
    }
  }
  return n;
}

/** The mean absolute channel difference of two same-sized images over a rectangle. */
export function difference(a, b, x0 = 0, y0 = 0, x1 = a.width, y1 = a.height) {
  let sum = 0, n = 0;
  for (let y = Math.max(0, Math.round(y0)); y < Math.min(a.height, Math.round(y1)); y++) {
    for (let x = Math.max(0, Math.round(x0)); x < Math.min(a.width, Math.round(x1)); x++) {
      const o = (y * a.width + x) * 4;
      sum += Math.abs(a.pixels[o] - b.pixels[o]) + Math.abs(a.pixels[o + 1] - b.pixels[o + 1])
        + Math.abs(a.pixels[o + 2] - b.pixels[o + 2]);
      n += 3;
    }
  }
  return n ? sum / n : 0;
}
