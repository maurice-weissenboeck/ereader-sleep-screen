// The tones: the screen's pixels in the greys (or colours) the screen shows.
//   dither  16 greys (0, 17, …, 255) with Floyd–Steinberg error diffusion (7/16, 3/16, 5/16, 1/16), left to right
//   grey16  16 greys, each pixel rounded to the nearest
//   bw      2 tones (0 and 255) with the same error diffusion
//   colour  16 levels per channel (4,096 colours) with the same error diffusion, each channel on its own
// A grey is the luma of a pixel: 0.2126 R + 0.7152 G + 0.0722 B (the Rec. 709 weights) on its sRGB values as stored,
// gamma-encoded and not turned into linear light, rounded.
// Every step is plain arithmetic in doubles, so the result is the same wherever it runs.

import { endsBand } from './resample.mjs';

/**
 * The grey plane of an RGBA picture (one byte per pixel), from which the grey tones are cut.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 */
export function greyOf(rgba, width, height) {
  const out = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) out[i] = Math.round(0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2]);
  return out;
}

/**
 * Applies a tone in place to an image of the screen's pixels (one channel for the grey tones, three for colour).
 * @param {import('./resample.mjs').Image} image
 * @param {import('./limits.mjs').Tone} tone
 * @returns {Generator<number, import('./resample.mjs').Image>}
 */
export function* applyTone(image, tone) {
  const { data, width, height, channels } = image;
  if ((tone === 'colour') !== (channels === 3)) throw new Error(`tone ${tone} on an image of ${channels} channel(s)`);
  if (tone === 'grey16') {
    for (let y = 0; y < height; y++) {
      for (let i = y * width, end = i + width; i < end; i++) data[i] = Math.round(data[i] / 17) * 17;
      if (endsBand(y, height)) yield (y + 1) / height;
    }
    return image;
  }
  if (tone !== 'dither' && tone !== 'bw' && tone !== 'colour') throw new Error(`unknown tone ${tone}`);
  const step = tone === 'bw' ? 255 : 17;
  const rowLen = width * channels;
  // The error carried into this row and the next, with one spare pixel at each end: the error that falls past the
  // left or right edge goes there and is never read, so the edges need no check of their own.
  let cur = new Float64Array(rowLen + 2 * channels);
  let next = new Float64Array(rowLen + 2 * channels);
  for (let y = 0; y < height; y++) {
    const line = y * rowLen;
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < channels; c++) {
        const e = (x + 1) * channels + c; // index in the error rows
        const old = data[line + x * channels + c] + cur[e];
        const clamped = old < 0 ? 0 : old > 255 ? 255 : old;
        const now = Math.round(clamped / step) * step;
        const err = old - now;
        data[line + x * channels + c] = now;
        cur[e + channels] += (err * 7) / 16;
        if (y + 1 < height) {
          next[e - channels] += (err * 3) / 16;
          next[e] += (err * 5) / 16;
          next[e + channels] += err / 16;
        }
      }
    }
    const done = cur;
    cur = next;
    next = done;
    next.fill(0);
    if (endsBand(y, height)) yield (y + 1) / height;
  }
  return image;
}
