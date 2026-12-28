import { convertIndexedToRgb, decode as decodePng, encode as encodePng, hasPngSignature } from "fast-png";
import { decode as decodeJpeg } from "jpeg-js";

// Plain JavaScript, because the site runs where sharp's native library can't
// (docs/CLOUDFLARE.md). cloudflare/test/cutout.test.mjs holds it against sharp.

const SIZE = 600;

/** `data` is RGBA, 8 bits each. */
type Picture = { width: number; height: number; data: Uint8Array };

/** A PNG or a JPEG, which is what Gemini draws. */
function decode(bytes: Uint8Array): Picture {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const { width, height, data } = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 100 });
    return { width, height, data };
  }
  if (!hasPngSignature(bytes)) throw new Error("The illustration came in a format this can't read.");
  const png = decodePng(bytes);
  const { width, height } = png;
  // 1, 2 and 4 bits only come with a palette here. Grey of so few levels isn't a drawing.
  if (!png.palette && png.depth < 8) throw new Error("The illustration came in a format this can't read.");
  const source = png.palette ? convertIndexedToRgb(png) : png.data;
  const channels = source.length / (width * height);
  const shift = png.depth === 16 ? 8 : 0;
  const colours = channels > 2 ? 3 : 1;
  const data = new Uint8Array(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const from = pixel * channels;
    const to = pixel * 4;
    for (let c = 0; c < 3; c += 1) data[to + c] = source[from + (colours === 3 ? c : 0)] >> shift;
    data[to + 3] = channels > colours ? source[from + colours] >> shift : 255;
  }
  return { width, height, data };
}

/** Makes the near-white area that touches an outside edge transparent. */
function clearBackground({ width, height, data }: Picture): void {
  const seen = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let read = 0;
  let write = 0;

  const isBackground = (pixel: number) => {
    const offset = pixel * 4;
    if (data[offset + 3] === 0) return true;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    return Math.min(r, g, b) >= 225 && Math.max(r, g, b) - Math.min(r, g, b) <= 22;
  };
  const add = (pixel: number) => {
    if (pixel < 0 || pixel >= seen.length || seen[pixel] || !isBackground(pixel)) return;
    seen[pixel] = 1;
    queue[write++] = pixel;
  };

  for (let x = 0; x < width; x += 1) {
    add(x);
    add((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    add(y * width);
    add(y * width + width - 1);
  }

  while (read < write) {
    const pixel = queue[read++];
    const x = pixel % width;
    if (x > 0) add(pixel - 1);
    if (x < width - 1) add(pixel + 1);
    if (pixel >= width) add(pixel - width);
    if (pixel < width * (height - 1)) add(pixel + width);
  }

  for (let pixel = 0; pixel < seen.length; pixel += 1) {
    if (seen[pixel]) data[pixel * 4 + 3] = 0;
  }
}

/**
 * Cuts the empty edges off. A pixel counts when most of the nine around it show
 * something, so a stray dot doesn't keep an edge. An empty picture stays whole.
 */
function trim({ width, height, data }: Picture): Picture {
  const shows = (x: number, y: number) =>
    data[(Math.min(Math.max(y, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1)) * 4 + 3] > 10 ? 1 : 0;
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let around = 0;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) around += shows(x + dx, y + dy);
      if (around < 5) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  if (right < 0) return { width, height, data };
  const cut = { width: right - left + 1, height: bottom - top + 1 };
  const out = new Uint8Array(cut.width * cut.height * 4);
  for (let y = 0; y < cut.height; y += 1) {
    const from = ((top + y) * width + left) * 4;
    out.set(data.subarray(from, from + cut.width * 4), y * cut.width * 4);
  }
  return { ...cut, data: out };
}

/**
 * Which pixels of the old row make each pixel of the new one, and how much of each (Lanczos, three lobes).
 * `to` is rounded, so the new row is a bit longer or shorter than the old one. That goes to both ends.
 */
function shares(from: number, to: number, scale: number): Array<{ first: number; weights: number[] }> {
  const offset = (from - to * scale) / 2;
  const kernel = (x: number) => {
    if (x === 0) return 1;
    if (Math.abs(x) >= 3) return 0;
    const p = Math.PI * x;
    return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
  };
  return Array.from({ length: to }, (_, i) => {
    const centre = (i + 0.5) * scale - 0.5 + offset;
    const first = Math.ceil(centre - 3 * scale);
    const last = Math.floor(centre + 3 * scale);
    const weights = Array.from({ length: last - first + 1 }, (_, k) => kernel((first + k - centre) / scale));
    const sum = weights.reduce((a, b) => a + b, 0);
    return { first, weights: weights.map((w) => w / sum) };
  });
}

/** Shrinks to fit into 600 by 600, never enlarges. Colours count by how opaque they are, so no pale rim appears. */
function shrink(picture: Picture): Picture {
  const { width, height, data } = picture;
  const factor = Math.max(width, height) / SIZE;
  if (factor <= 1) return picture;
  const w = Math.max(1, Math.round(width / factor));
  const h = Math.max(1, Math.round(height / factor));

  const across = shares(width, w, factor);
  const half = new Float32Array(w * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const { first, weights } = across[x];
      const to = (y * w + x) * 4;
      for (let k = 0; k < weights.length; k += 1) {
        const from = (y * width + Math.min(Math.max(first + k, 0), width - 1)) * 4;
        const alpha = data[from + 3] * weights[k];
        half[to] += (data[from] * alpha) / 255;
        half[to + 1] += (data[from + 1] * alpha) / 255;
        half[to + 2] += (data[from + 2] * alpha) / 255;
        half[to + 3] += alpha;
      }
    }
  }

  const down = shares(height, h, factor);
  const out = new Uint8Array(w * h * 4);
  const sum = new Float64Array(4);
  const byte = (value: number) => Math.min(255, Math.max(0, Math.round(value)));
  for (let y = 0; y < h; y += 1) {
    const { first, weights } = down[y];
    for (let x = 0; x < w; x += 1) {
      sum.fill(0);
      for (let k = 0; k < weights.length; k += 1) {
        const from = (Math.min(Math.max(first + k, 0), height - 1) * w + x) * 4;
        for (let c = 0; c < 4; c += 1) sum[c] += half[from + c] * weights[k];
      }
      const to = (y * w + x) * 4;
      const alpha = Math.min(255, sum[3]);
      out[to + 3] = byte(alpha);
      if (out[to + 3]) for (let c = 0; c < 3; c += 1) out[to + c] = byte((sum[c] * 255) / alpha);
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Gemini sometimes renders a pale checkerboard instead of returning real
 * transparency. Remove only the near-white area connected to an outside edge,
 * so white plumage inside the bird is preserved. The result is also trimmed and
 * resized to the same web dimensions as the bundled illustrations.
 */
export function cutout(bytes: Uint8Array): Uint8Array {
  const picture = decode(bytes);
  clearBackground(picture);
  const { width, height, data } = shrink(trim(picture));
  return encodePng({ width, height, data, channels: 4, depth: 8 }, { zlib: { level: 9 } });
}
