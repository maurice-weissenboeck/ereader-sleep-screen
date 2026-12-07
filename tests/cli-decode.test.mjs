// Decoding for the command ereader-sleep-screen (cli/decode.mjs): an opaque PNG and a lossless WebP give exactly their
// own pixels; GIF and AVIF give their size; a JPEG's Exif orientation turns it as it is shown, in both directions;
// transparency lies on white; a picture with more pixels than the working size is scaled down to it; the page's
// refusals come with the page's sentences, also for a longest side that only the decoder finds, and a damaged picture
// with the command's own. The pictures are made here: PNGs by the engine's writer or by a few lines below, the others
// by sharp (the JPEG with an Exif segment set in by hand), so no picture file is needed.
// Run: npm test, which runs the files one after the other.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fflate from 'fflate';
import sharp from 'sharp';

import { NOT_READABLE, decode } from '../cli/decode.mjs';
import { LIMITS, REFUSALS, encodePng, pictureInfo, rgbaOf, run, workSize } from '../src/index.mjs';

/** A picture of w x h with a gradient in each channel, three channels (RGB) or one (grey). */
function gradient(width, height, channels) {
  const data = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) data[(y * width + x) * channels + c] = (x * 7 + y * 13 + c * 61) % 256;
    }
  }
  return { data, width, height, channels: /** @type {1 | 3} */ (channels) };
}

/** The CRC of a PNG chunk's type and body. @param {Uint8Array} bytes */
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** @param {string} type @param {Uint8Array} body */
function chunk(type, body) {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(body, 8);
  view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

/** A PNG with transparency (colour type 6, 8 bits, every row with filter 0), which the engine's writer never makes. */
function rgbaPng(width, height, /** @type {number[]} */ rgba) {
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head.set([8, 6, 0, 0, 0], 8);
  const rows = new Uint8Array(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) rows.set(rgba.slice(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return new Uint8Array(Buffer.concat([signature, chunk('IHDR', head), chunk('IDAT', fflate.zlibSync(rows)), chunk('IEND', new Uint8Array(0))]));
}

/**
 * A JPEG of 16 x 8 pixels, red on its left half and blue on its right, with an Exif segment whose orientation is
 * `orientation` (the segment the engine's header test uses).
 * @param {number} orientation
 */
async function jpegWithOrientation(orientation) {
  const pixels = new Uint8Array(16 * 8 * 3);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) pixels.set(x < 8 ? [255, 0, 0] : [0, 0, 255], (y * 16 + x) * 3);
  const jpeg = await sharp(pixels, { raw: { width: 16, height: 8, channels: 3 } }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
  const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const app1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
  return new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), Buffer.from(app1), jpeg.subarray(2)]));
}

/** The decoded picture; fails when it was refused. @param {Uint8Array} bytes */
async function decoded(bytes) {
  const result = await decode(bytes);
  if (result.kind === 'refused') assert.fail(`refused: ${result.message}`);
  return result;
}

/** The RGBA of the pixel at (x, y). @param {{ rgba: Uint8Array, width: number }} picture */
const pixel = (picture, x, y) => [...picture.rgba.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4)];

/** Whether two colours differ by at most `by` in every channel. */
const near = (/** @type {number[]} */ a, /** @type {number[]} */ b, by) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= by);

describe('what the decoder gives', () => {
  test('an opaque PNG, RGB or grey, gives exactly its own pixels, opaque', async () => {
    for (const channels of [3, 1]) {
      const image = gradient(37, 23, channels);
      const picture = await decoded(run(encodePng(image, fflate)));
      assert.deepEqual([picture.width, picture.height], [37, 23]);
      assert.ok(picture.rgba instanceof Uint8Array);
      assert.equal(Buffer.compare(Buffer.from(picture.rgba), Buffer.from(rgbaOf(image).data)), 0, `${channels} channel(s)`);
    }
  });

  test('a lossless WebP gives exactly its own pixels; a GIF and an AVIF give their size', async () => {
    const image = gradient(37, 23, 3);
    const raw = { raw: { width: 37, height: 23, channels: /** @type {3} */ (3) } };
    const webp = await decoded(new Uint8Array(await sharp(image.data, raw).webp({ lossless: true }).toBuffer()));
    assert.deepEqual([webp.width, webp.height], [37, 23]);
    assert.equal(Buffer.compare(Buffer.from(webp.rgba), Buffer.from(rgbaOf(image).data)), 0);
    for (const format of /** @type {const} */ (['gif', 'avif'])) {
      const bytes = new Uint8Array(await sharp(image.data, raw).toFormat(format).toBuffer());
      // the page reads the same size from the header
      assert.deepEqual(pictureInfo(bytes), { type: format, width: 37, height: 23 });
      const picture = await decoded(bytes);
      assert.deepEqual([picture.width, picture.height], [37, 23], format);
    }
  });

  test('a JPEG is turned by its Exif orientation as it is shown: 6 turns it clockwise, 8 the other way', async () => {
    const red = [255, 0, 0, 255];
    const blue = [0, 0, 255, 255];
    const upright = await decoded(await jpegWithOrientation(1));
    assert.deepEqual([upright.width, upright.height], [16, 8]);
    assert.ok(near(pixel(upright, 1, 4), red, 6) && near(pixel(upright, 14, 4), blue, 6));
    for (const [orientation, top, bottom] of [[6, red, blue], [8, blue, red]]) {
      const bytes = await jpegWithOrientation(/** @type {number} */ (orientation));
      // the engine's header reader sees the same size as the decoder
      assert.deepEqual(pictureInfo(bytes), { type: 'jpeg', width: 8, height: 16 });
      const picture = await decoded(bytes);
      assert.deepEqual([picture.width, picture.height], [8, 16], `orientation ${orientation}`);
      assert.ok(near(pixel(picture, 4, 1), /** @type {number[]} */ (top), 6), `orientation ${orientation}: top ${pixel(picture, 4, 1)}`);
      assert.ok(near(pixel(picture, 4, 14), /** @type {number[]} */ (bottom), 6), `orientation ${orientation}: bottom ${pixel(picture, 4, 14)}`);
    }
  });

  test('transparency lies on white: clear is white, opaque stays, half is half way', async () => {
    const bytes = rgbaPng(4, 1, [255, 0, 0, 0, 0, 0, 255, 255, 0, 255, 0, 128, 0, 0, 0, 1]);
    const picture = await decoded(bytes);
    assert.deepEqual(pixel(picture, 0, 0), [255, 255, 255, 255]);
    assert.deepEqual(pixel(picture, 1, 0), [0, 0, 255, 255]);
    assert.ok(near(pixel(picture, 2, 0), [127, 255, 127, 255], 1), String(pixel(picture, 2, 0)));
    assert.ok(near(pixel(picture, 3, 0), [254, 254, 254, 255], 1), String(pixel(picture, 3, 0)));
  });

  test('a picture with more pixels than the working size is scaled down to it, keeping its shape', async () => {
    // 12,000 x 1,334 pixels: the longest side the page takes, and just above LIMITS.workPixels
    const width = LIMITS.maxSide;
    const height = 1334;
    assert.ok(width * height > LIMITS.workPixels);
    const flat = { data: new Uint8Array(width * height).fill(90), width, height, channels: /** @type {1} */ (1) };
    const picture = await decoded(run(encodePng(flat, fflate)));
    const want = workSize({ width, height });
    assert.deepEqual([picture.width, picture.height], [want.width, want.height]);
    assert.ok(picture.width * picture.height <= LIMITS.workPixels);
    // a flat grey stays flat when scaled down (within one level), and opaque
    for (let i = 0; i < picture.rgba.length; i++) {
      const want = i % 4 === 3 ? 255 : 90;
      if (Math.abs(picture.rgba[i] - want) > 1) assert.fail(`pixel ${Math.floor(i / 4)}: ${pixel(picture, Math.floor(i / 4) % picture.width, Math.floor(i / 4 / picture.width))}`);
    }
  });
});

describe('what is refused', () => {
  const small = run(encodePng(gradient(10, 10, 3), fflate));

  test("the page's refusals, with the page's sentences: not a picture, larger than 40 MB, longer than 12,000 pixels", async () => {
    assert.deepEqual(await decode(new TextEncoder().encode('just some text')), { kind: 'refused', code: 'not-a-picture', message: REFUSALS['not-a-picture'] });
    const large = new Uint8Array(LIMITS.maxBytes + 1);
    large.set(small);
    assert.deepEqual(await decode(large), { kind: 'refused', code: 'too-large', message: REFUSALS['too-large'] });
    const long = small.slice();
    new DataView(long.buffer).setUint32(16, LIMITS.maxSide + 1);
    assert.deepEqual(await decode(long), { kind: 'refused', code: 'too-long', message: REFUSALS['too-long'] });
  });

  test("a longest side above the limit that only the decoder finds: the page's sentence", async () => {
    // a GIF of 12,001 x 1 pixels whose screen says 16 x 1: the page reads the screen's size, the decoder makes the
    // screen as large as the first frame
    const width = LIMITS.maxSide + 1;
    const gif = new Uint8Array(await sharp(new Uint8Array(width * 3).fill(120), { raw: { width, height: 1, channels: 3 } }).gif().toBuffer());
    new DataView(gif.buffer, gif.byteOffset).setUint16(6, 16, true);
    assert.deepEqual(pictureInfo(gif), { type: 'gif', width: 16, height: 1 });
    assert.deepEqual(await decode(gif), { kind: 'refused', code: 'too-long', message: REFUSALS['too-long'] });
  });

  test("a file that looks like a picture but cannot be read: cut after its header, or with damaged data; the command's sentence", async () => {
    const cut = small.subarray(0, 45);
    assert.ok(pictureInfo(cut) !== null, 'the header alone passes the page');
    assert.deepEqual(await decode(cut), { kind: 'refused', code: 'not-readable', message: NOT_READABLE });
    const damaged = small.slice();
    // the compressed rows start after the signature (8), IHDR (25) and IDAT's length and type (8)
    damaged.fill(0xff, 41, 60);
    assert.deepEqual(await decode(damaged), { kind: 'refused', code: 'not-readable', message: NOT_READABLE });
  });

  test('the sentence for a damaged picture is one sentence and does not name a browser', () => {
    assert.match(NOT_READABLE, /^[^\n]+\.$/);
    assert.ok(!/browser/i.test(NOT_READABLE));
  });
});
