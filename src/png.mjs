// The PNG writer: IHDR, IDAT, IEND and nothing else (no time, no text, no colour profile), 8 bits per sample, grey
// (colour type 0) for the grey tones and RGB (colour type 2) for colour, every row with filter 0. The deflate stream
// comes from fflate's Zlib at a fixed level, pushed in bands of BAND rows (the last one may be shorter), so the same
// pixels and the same version of fflate give the same bytes in the browser and in Node. fflate is passed in (`Zlib`,
// `zlibSync`, `unzlibSync`) rather than imported, because the worker loads fflate's browser build from a path
// relative to its own file (./vendor/fflate.mjs), while the command and the tests load fflate from npm.
//
// The finished stream is inflated once (unzlibSync) and compared with the rows before it is written. fflate 0.8.3's
// streaming Zlib, fed in several pushes, can write a back-reference that reaches before the start of the stream (its
// issue 300, fixed in 0.8.4): libpng, zlib and fflate's own inflater refuse such a file. Only then are the same rows
// deflated once more in one step (zlibSync, the same level) and written as one IDAT chunk instead; a stream that
// inflates keeps its bytes. Both happen after the last band's pause, in one step without a pause of its own.
//
// A caller that passes `Zlib` alone, as the README of version 1.0.0 showed it, gets the stream unchecked: the same
// bytes, and safe from fflate 0.8.4 on.

import { BAND } from './resample.mjs';

/** The deflate level; changing it changes every file's bytes (tests/engine.test.mjs pins one). */
export const LEVEL = 6;

/** @typedef {(data: Uint8Array<ArrayBuffer>, final: boolean) => void} OnData takes the compressed bytes */
/** @typedef {0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9} Level */

/**
 * The parts of fflate this writer uses, as fflate's own types declare them: its Zlib stream, and zlibSync and
 * unzlibSync, which deflate and inflate in one step. The finished stream is checked only when both are given.
 * @typedef { {
 *   Zlib: new (opts: { level: Level }, cb?: OnData) => {
 *     push(data: Uint8Array, final?: boolean): void,
 *     ondata?: OnData,
 *   },
 *   zlibSync?: (data: Uint8Array, opts: { level: Level }) => Uint8Array,
 *   unzlibSync?: (data: Uint8Array) => Uint8Array,
 * } } Fflate
 */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
/** The CRC of `bytes` from `crc` on, before the final XOR. @param {Uint8Array} bytes @param {number} [crc] */
function crc32(bytes, crc = 0xffffffff) {
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return crc;
}

/** A chunk: its length, its type (four letters), `body` and its CRC. @param {string} type @param {Uint8Array} body */
function chunk(type, body) {
  const out = new Uint8Array(12 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  view.setUint32(8 + body.length, (crc32(out.subarray(4, 8 + body.length)) ^ 0xffffffff) >>> 0);
  return out;
}

/**
 * The bytes of `parts`, joined.
 * @param {Uint8Array[]} parts
 */
function joined(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * Whether a zlib stream inflates (unzlibSync, which refuses a back-reference before the stream's start) to exactly
 * the filtered rows of `image`: each row its filter byte 0, then its samples.
 * @param {Uint8Array} stream
 * @param {import('./resample.mjs').Image} image
 * @param {NonNullable<Fflate['unzlibSync']>} unzlibSync
 */
function inflatesTo(stream, { data, width, height, channels }, unzlibSync) {
  let raw;
  try {
    raw = unzlibSync(stream);
  } catch {
    return false;
  }
  const rowLen = width * channels;
  if (raw.length !== height * (rowLen + 1)) return false;
  for (let y = 0, from = 0, at = 0; y < height; y++) {
    if (raw[at++] !== 0) return false;
    for (const end = from + rowLen; from < end; ) if (raw[at++] !== data[from++]) return false;
  }
  return true;
}

/**
 * @param {import('./resample.mjs').Image} image
 * @param {Fflate} fflate
 * @returns {Generator<number, Uint8Array<ArrayBuffer>>}
 */
export function* encodePng(image, { Zlib, zlibSync, unzlibSync }) {
  const { data, width, height, channels } = image;
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = 8; // bits per sample
  head[9] = channels === 3 ? 2 : 0; // RGB or grey
  // compression, filter method and interlace: 0
  /** @type {Uint8Array[]} the IDAT chunks, one for each piece of the stream */
  let idat = [];
  const zlib = new Zlib({ level: LEVEL });
  zlib.ondata = (bytes) => {
    if (bytes.length) idat.push(chunk('IDAT', bytes));
  };
  const rowLen = width * channels;
  for (let y0 = 0; y0 < height; y0 += BAND) {
    const rows = Math.min(BAND, height - y0);
    const band = new Uint8Array(rows * (rowLen + 1));
    for (let r = 0; r < rows; r++) band.set(data.subarray((y0 + r) * rowLen, (y0 + r + 1) * rowLen), r * (rowLen + 1) + 1);
    zlib.push(band, y0 + rows >= height);
    yield (y0 + rows) / height;
  }
  // an IDAT chunk's data is its body: after its length and type (8 bytes), before its CRC (4 bytes)
  if (zlibSync && unzlibSync && !inflatesTo(joined(idat.map((c) => c.subarray(8, -4))), image, unzlibSync)) {
    const rows = new Uint8Array(height * (rowLen + 1));
    for (let y = 0; y < height; y++) rows.set(data.subarray(y * rowLen, (y + 1) * rowLen), y * (rowLen + 1) + 1);
    const stream = zlibSync(rows, { level: LEVEL });
    if (!inflatesTo(stream, image, unzlibSync)) throw new Error("the PNG's deflate stream does not inflate to its rows, neither streamed nor made in one step");
    idat = [chunk('IDAT', stream)];
  }
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return joined([signature, chunk('IHDR', head), ...idat, chunk('IEND', new Uint8Array(0))]);
}
