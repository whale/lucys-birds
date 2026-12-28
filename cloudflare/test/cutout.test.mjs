// lib/cutout.ts has to give the pictures that sharp gave on Vercel. sharp does the same job here, for comparison.
import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { cutout } from "../../lib/cutout.ts";

/** What lib/generated-art.ts did with sharp, up to the move. */
async function withSharp(bytes) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info, seen = new Uint8Array(width * height), queue = [];
  const add = (p) => {
    const [r, g, b, a] = data.subarray(p * 4, p * 4 + 4);
    if (seen[p] || !(a === 0 || (Math.min(r, g, b) >= 225 && Math.max(r, g, b) - Math.min(r, g, b) <= 22))) return;
    seen[p] = 1; queue.push(p);
  };
  for (let x = 0; x < width; x++) { add(x); add((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { add(y * width); add(y * width + width - 1); }
  for (let p; (p = queue.pop()) !== undefined;) {
    if (p % width) add(p - 1);
    if (p % width < width - 1) add(p + 1);
    if (p >= width) add(p - width);
    if (p < width * (height - 1)) add(p + width);
  }
  seen.forEach((yes, p) => { if (yes) data[p * 4 + 3] = 0; });
  return sharp(data, { raw: info }).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 } }).resize(600, 600, { fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
}

/** A bird on near-white paper, 1024 by 1024, as Gemini sends one. */
async function drawn(file, { size = 820, paper = "#fcfcfb", dot = true } = {}) {
  const bird = await sharp(`public/illustrations/${file}`).resize(size, size, { fit: "inside" }).png().toBuffer();
  const layers = [{ input: bird }];
  // A single dark pixel in a corner, which must not keep the empty edge.
  if (dot) layers.push({ input: { create: { width: 1, height: 1, channels: 4, background: "#333" } }, left: 20, top: 30 });
  return sharp({ create: { width: 1024, height: 1024, channels: 4, background: paper } }).composite(layers);
}

/** Seen on white and on dark grey, because the colour under a transparent pixel doesn't show. */
async function compare(bytes) {
  const [mine, theirs] = [Buffer.from(cutout(bytes)), await withSharp(bytes)];
  const [a, b] = await Promise.all([mine, theirs].map((x) => sharp(x).metadata()));
  assert.deepEqual([a.format, a.width, a.height, a.channels], ["png", b.width, b.height, 4]);
  let sum = 0, count = 0, off = 0;
  for (const background of ["#ffffff", "#333333"]) {
    const [p, q] = await Promise.all([mine, theirs].map((x) => sharp(x).flatten({ background }).raw().toBuffer()));
    p.forEach((v, i) => { const d = Math.abs(v - q[i]); sum += d; count++; if (d > 32) off++; });
  }
  return { mean: sum / count, off: off / count, bytes: mine.length / theirs.length, size: [a.width, a.height] };
}

const cases = {
  "a PNG on near-white paper": async () => (await drawn("regulus-satrapa.png")).png().toBuffer(),
  "a JPEG": async () => (await drawn("myiarchus-crinitus.png")).flatten().jpeg({ quality: 95 }).toBuffer(),
  "a PNG that is transparent already": async () => (await drawn("nannopterum-auritum.png", { paper: "#ffffff00" })).png().toBuffer(),
  "16 bits": async () => (await drawn("cyanocitta-cristata-2.png")).toColourspace("rgb16").png().toBuffer(),
  "a PNG with a palette": async () => (await drawn("cyanocitta-cristata.png")).png({ palette: true }).toBuffer(),
  "one that is small already": async () => (await drawn("regulus-satrapa.png", { size: 400 })).png().toBuffer(),
};
for (const [name, make] of Object.entries(cases)) test(`the same as with sharp: ${name}`, async (t) => {
  const seen = await compare(await make());
  t.diagnostic(JSON.stringify(seen));
  // Out of 255. Two programs read a JPEG a little differently, and on the bird's edge that can tip a pixel over.
  assert.ok(seen.mean < 0.5 && seen.off < 0.002, JSON.stringify(seen));
  assert.ok(Math.max(...seen.size) <= 600 && seen.bytes < 1.25, JSON.stringify(seen));
});

test("an empty picture stays one, and anything else is refused", async () => {
  const empty = await sharp({ create: { width: 700, height: 700, channels: 3, background: "#fcfcfb" } }).png().toBuffer();
  assert.deepEqual((await compare(empty)).size, [600, 600]);
  for (const bad of [await (await drawn("regulus-satrapa.png")).webp().toBuffer(), Buffer.from("no picture"), Buffer.alloc(0)]) assert.throws(() => cutout(bad));
});
