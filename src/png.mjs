// The PNG writer: IHDR, IDAT, IEND and nothing else (no time, no text, no colour profile), 8 bits per sample, grey
// (colour type 0) for the grey tones and RGB (colour type 2) for colour, every row with filter 0. The deflate stream
// comes from fflate's Zlib at a fixed level, pushed in bands of BAND rows (the last one may be shorter), so the same
// pixels and the same version of fflate give the same bytes in the browser and in Node. fflate is passed in (`Zlib`)
// rather than imported, because the worker loads fflate's browser build from a path relative to its own file
// (./vendor/fflate.mjs), while the command and the tests load fflate from npm.

import { BAND } from './resample.mjs';

/** The deflate level; changing it changes every file's bytes (tests/engine.test.mjs pins one). */
export const LEVEL = 6;

/** @typedef {(data: Uint8Array<ArrayBuffer>, final: boolean) => void} OnData takes the compressed bytes */

/**
 * The part of fflate this writer uses, its Zlib stream, as fflate's own types declare it.
 * @typedef { { Zlib: new (opts: { level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 }, cb?: OnData) => {
 *   push(data: Uint8Array, final?: boolean): void,
 *   ondata?: OnData,
 * } } } Fflate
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
 * @param {import('./resample.mjs').Image} image
 * @param {Fflate} fflate
 * @returns {Generator<number, Uint8Array<ArrayBuffer>>}
 */
export function* encodePng(image, { Zlib }) {
  const { data, width, height, channels } = image;
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  head[8] = 8; // bits per sample
  head[9] = channels === 3 ? 2 : 0; // RGB or grey
  // compression, filter method and interlace: 0
  /** @type {Uint8Array[]} */
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head)];
  const zlib = new Zlib({ level: LEVEL });
  zlib.ondata = (bytes) => {
    if (bytes.length) parts.push(chunk('IDAT', bytes));
  };
  const rowLen = width * channels;
  for (let y0 = 0; y0 < height; y0 += BAND) {
    const rows = Math.min(BAND, height - y0);
    const band = new Uint8Array(rows * (rowLen + 1));
    for (let r = 0; r < rows; r++) band.set(data.subarray((y0 + r) * rowLen, (y0 + r + 1) * rowLen), r * (rowLen + 1) + 1);
    zlib.push(band, y0 + rows >= height);
    yield (y0 + rows) / height;
  }
  parts.push(chunk('IEND', new Uint8Array(0)));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
