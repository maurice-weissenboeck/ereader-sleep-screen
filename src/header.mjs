// What a picture is, read from its first bytes before anything decodes it: the type, and the size as it is shown
// (a JPEG's Exif orientation 5 to 8 and an AVIF's irot by 90 or 270 degrees turn it, so width and height swap; an
// AVIF's clap crops it). The page refuses a file here, and sizes the decoded copy from here, so a large picture never
// needs its full size in memory (LIMITS.workPixels).
//
// A WebP or a PNG gives its stored size, also when its Exif data asks for a quarter turn (orientation 5 to 8): the
// EXIF chunk of a WebP and the eXIf chunk of a PNG are places where decoders do not agree whether the orientation
// applies. One decoder turns such a picture, another shows it as stored, and which browser does what is not known. So
// no size read here is right for every decoder, and such a file is marked `turnInDoubt` instead: a decoder may give
// its width and height swapped. The page's worker then asks the browser for no size and scales the picture it gets.
// A JPEG and an AVIF are never marked, because the decoders turn them as their size here says (with one exception for
// rare JPEGs, in jpeg below).
// The mark errs on one side: a file that a decoder might turn is marked, because a mark too many costs memory and a
// mark too few stretches the picture.

import { LIMITS, Refused } from './limits.mjs';

/** The bytes from a file's start that are read first; needsWholeFile says when a file is read whole. */
export const HEAD_BYTES = 1024 * 1024;

/** @typedef {(b: Uint8Array, i: number) => number} ReadAt reads a number from the bytes `b` at index `i` */
/** @typedef {(b: Uint8Array, i: number, n: number) => string} ReadText reads `n` bytes from index `i` as text */

/** @type {ReadAt} */ const u16be = (b, i) => (b[i] << 8) | b[i + 1];
/** @type {ReadAt} */ const u16le = (b, i) => b[i] | (b[i + 1] << 8);
/** @type {ReadAt} */ const u32be = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
/** @type {ReadAt} */ const u32le = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
/** @type {ReadAt} */ const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
/** @type {ReadText} */ const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

/** @typedef {'jpeg' | 'png' | 'webp' | 'gif' | 'avif'} PictureType */

/**
 * @typedef { { type: PictureType, width: number, height: number, turnInDoubt?: true } } PictureInfo a picture's type
 *   and its size as shown. turnInDoubt, set only on a WebP or a PNG and absent otherwise: the file's Exif data asks
 *   for a quarter turn that decoders may or may not apply, so a decoder may give the size with width and height
 *   swapped.
 */

/**
 * @typedef { { info: PictureInfo | null, settled: boolean } } Reading what some first bytes of a file say. info: as
 *   pictureInfo returns it. settled: no more bytes of the same file can change info. It is false for a JPEG or an
 *   AVIF whose size is not in the bytes yet, and for a PNG or a WebP whose Exif data may still follow.
 */

/**
 * @param {Uint8Array} b the first bytes of a file (or all of them)
 * @returns {PictureInfo | null} null: not a picture this page reads, or its size is not in these bytes
 */
export function pictureInfo(b) {
  return reading(b).info;
}

/**
 * What the bytes say, and whether they say all the file would.
 * @param {Uint8Array} b
 * @returns {Reading}
 */
function reading(b) {
  if (b.length >= 24 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && ascii(b, 12, 4) === 'IHDR') {
    return withExif(sized('png', u32be(b, 16), u32be(b, 20)), pngTurn, b);
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return untilSized(jpeg(b));
  if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return withExif(webp(b), webpTurn, b);
  if (b.length >= 10 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) {
    return { info: sized('gif', u16le(b, 6), u16le(b, 8)), settled: true };
  }
  if (isAvif(b)) return untilSized(avif(b));
  return { info: null, settled: true };
}

/**
 * A JPEG or an AVIF: a size settles it; without one, more bytes may give it.
 * @param {PictureInfo | null} info
 * @returns {Reading}
 */
const untilSized = (info) => ({ info, settled: info !== null });

/**
 * A PNG or a WebP: its stored size, marked turnInDoubt when its Exif data asks for a quarter turn. A file without a
 * size is refused, so its Exif data is not read.
 * @param {PictureInfo | null} info
 * @param {(b: Uint8Array) => ExifTurn} turnOf pngTurn or webpTurn
 * @param {Uint8Array} b
 * @returns {Reading}
 */
function withExif(info, turnOf, b) {
  if (!info) return { info, settled: true };
  const turn = turnOf(b);
  return { info: turn === 'turn' ? { ...info, turnInDoubt: true } : info, settled: turn !== 'unsettled' };
}

/**
 * The type and size, or null unless both sides are above 0.
 * @param {PictureType} type
 * @param {number} width
 * @param {number} height
 * @returns {PictureInfo | null}
 */
function sized(type, width, height) {
  return width > 0 && height > 0 ? { type, width, height } : null;
}

/**
 * A JPEG's size as shown, from its first frame header, turned by the orientation of its first Exif segment: the first
 * APP1 segment that starts with "Exif\0\0" and holds more than those 6 bytes. That is the segment Chromium (Skia's
 * SkJpegMetadataDecoder), Safari (ImageIO) and sharp apply, also when it holds no orientation and a later one does;
 * an APP1 segment of another kind (XMP) before it does not count. Firefox reads only the first APP1 segment of any
 * kind, so it applies no orientation to a JPEG whose first APP1 segment is XMP or an empty Exif one; such a file is not
 * marked turnInDoubt either, and a quarter turn in its Exif segment stretches it there.
 * @param {Uint8Array} b
 */
function jpeg(b) {
  let i = 2;
  let turned = false;
  let exifSeen = false;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    let m = b[i + 1];
    while (m === 0xff && i + 2 < b.length) m = b[++i + 1];
    i += 2;
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) continue; // markers without a length
    if (i + 2 > b.length) return null;
    const len = u16be(b, i);
    if (len < 2) return null;
    if (m === 0xe1 && !exifSeen && len > 8 && i + 8 <= b.length && ascii(b, i + 2, 6) === 'Exif\0\0') {
      exifSeen = true;
      turned = exifTurned(b, i + 8, Math.min(b.length, i + len));
    }
    // SOF0 to SOF15, without DHT (C4), JPG (C8) and DAC (CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (i + 7 > b.length) return null;
      const height = u16be(b, i + 3);
      const width = u16be(b, i + 5);
      return turned ? sized('jpeg', height, width) : sized('jpeg', width, height);
    }
    if (m === 0xda) return null; // the scan starts and no frame header came first
    i += len;
  }
  return null;
}

/**
 * true when the Exif orientation (tag 0x0112 of IFD0) is 5, 6, 7 or 8: the picture is shown turned by 90 degrees
 * @param {Uint8Array} b
 * @param {number} start where the Exif data (its TIFF header) starts
 * @param {number} end where the segment or the bytes end
 */
function exifTurned(b, start, end) {
  if (start + 8 > end) return false;
  const little = ascii(b, start, 2) === 'II';
  if (!little && ascii(b, start, 2) !== 'MM') return false;
  const r16 = (/** @type {number} */ i) => (little ? u16le(b, i) : u16be(b, i));
  const r32 = (/** @type {number} */ i) => (little ? (u16le(b, i) | (u16le(b, i + 2) << 16)) >>> 0 : u32be(b, i));
  const ifd = start + r32(start + 4);
  if (ifd + 2 > end) return false;
  const n = r16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > end) return false;
    if (r16(e) === 0x0112) {
      const v = r16(e + 8);
      return v >= 5 && v <= 8;
    }
  }
  return false;
}

/**
 * @typedef {'turn' | 'none' | 'unsettled'} ExifTurn what the Exif data of a PNG or a WebP says, as far as the bytes
 *   go. turn: an Exif block in them asks for a quarter turn. none: the file holds no such block. unsettled: the
 *   bytes end before the walk can tell, and the rest of the file may hold one.
 */

/**
 * true when the Exif block between `start` and `end` asks for a quarter turn. The block is a TIFF header with its
 * IFDs (exifTurned), with or without the six bytes "Exif\0\0" in front that start a JPEG's Exif segment, as writers
 * differ (sharp writes them into a WebP's EXIF chunk, not into a PNG's eXIf chunk). An orientation tag cut off by
 * `end` asks for nothing.
 * @param {Uint8Array} b
 * @param {number} start
 * @param {number} end
 */
function exifBlockTurned(b, start, end) {
  const tiff = start + 6 <= end && ascii(b, start, 6) === 'Exif\0\0' ? start + 6 : start;
  return exifTurned(b, tiff, end);
}

/**
 * The quarter turn a PNG's eXIf chunks ask for. A chunk is its length (32 bits), its type (four letters), its data
 * and a CRC (4 bytes, not checked here). A PNG may carry eXIf anywhere between IHDR and IEND, before or after its
 * picture data (IDAT), so only IEND settles that there is none; any eXIf that asks for a quarter turn settles that
 * there is one, also when a decoder would take another eXIf or none. A chunk cut off by the end of the bytes is read
 * as far as they go. Each step of the walk moves on by at least 12 bytes, whatever a length says, and the walk stops
 * where the bytes end.
 * @param {Uint8Array} b
 * @returns {ExifTurn}
 */
function pngTurn(b) {
  // the signature takes 8 bytes; the first chunk is IHDR
  for (let i = 8; i + 8 <= b.length; ) {
    const length = u32be(b, i);
    const type = ascii(b, i + 4, 4);
    const data = i + 8;
    if (type === 'IEND') return 'none';
    if (type === 'eXIf' && exifBlockTurned(b, data, Math.min(data + length, b.length))) return 'turn';
    i = data + length + 4;
  }
  return 'unsettled';
}

/**
 * The quarter turn a WebP's EXIF chunks ask for. The chunks follow the RIFF header (12 bytes) up to the end that the
 * RIFF size gives (it counts the bytes after its own field). A chunk is its type (four letters), its size (32 bits,
 * little-endian) and its data, padded to an even length. The EXIF chunk comes after the picture data, and the flags
 * of the first chunk, VP8X, announce it (bit 3 of the byte after the chunk's header). libwebp, which reads WebP for
 * many decoders, takes the EXIF chunk only when it is announced; another decoder may not ask. So an EXIF chunk counts
 * either way, but only an announced one keeps the walk unsettled until the RIFF end: an unannounced one is read as
 * far as the bytes at hand go, and the file is not read whole for it. Each step of the walk moves on by at least 8
 * bytes and stops where the bytes or the RIFF end.
 * @param {Uint8Array} b
 * @returns {ExifTurn}
 */
function webpTurn(b) {
  const announced = ascii(b, 12, 4) === 'VP8X' && (b[20] & 0x08) !== 0;
  const riffEnd = 8 + u32le(b, 4);
  const end = Math.min(b.length, riffEnd);
  /** @type {ExifTurn} what a walk that found no turn says: unsettled only while an announced chunk may still come */
  const found = announced && riffEnd > b.length ? 'unsettled' : 'none';
  for (let i = 12; i + 8 <= end; ) {
    const size = u32le(b, i + 4);
    const data = i + 8;
    if (ascii(b, i, 4) === 'EXIF' && exifBlockTurned(b, data, Math.min(data + size, end))) return 'turn';
    i = data + size + (size & 1);
  }
  return found;
}

/** A WebP's size, from its first chunk (VP8, VP8L or VP8X). @param {Uint8Array} b */
function webp(b) {
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8 ' && b.length >= 30) return sized('webp', u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff);
  if (chunk === 'VP8L' && b.length >= 25 && b[20] === 0x2f) {
    const [b0, b1, b2, b3] = [b[21], b[22], b[23], b[24]];
    return sized('webp', 1 + (((b1 & 0x3f) << 8) | b0), 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)));
  }
  if (chunk === 'VP8X' && b.length >= 30) return sized('webp', 1 + u24le(b, 24), 1 + u24le(b, 27));
  return null;
}

// An AVIF is a HEIF file: a tree of ISO BMFF boxes. Each box starts with its size and its four letter type, and a
// "full box" starts its content with a version (one byte) and flags (three bytes).

/**
 * @typedef { { type: string, body: number, end: number } } Box a whole box in the bytes: its type, where its content
 *   starts (after the size and the type) and where the box ends
 */

/**
 * The box at index `i`, or null when it does not lie whole between `i` and `end`. Its 32-bit size counts the whole
 * box; a size of 1 means that a 64-bit size follows the type. A size of 0 means that the box runs to the end of the
 * file, which these bytes may not reach, so it gives null, as does a size smaller than the box's own header.
 * @param {Uint8Array} b
 * @param {number} i
 * @param {number} end
 * @returns {Box | null}
 */
function boxAt(b, i, end) {
  if (i + 8 > end) return null;
  let size = u32be(b, i);
  let body = i + 8;
  if (size === 1) {
    if (i + 16 > end) return null;
    // exact below 2 ** 53, far beyond any file read here; a larger size ends past the bytes either way
    size = u32be(b, i + 8) * 2 ** 32 + u32be(b, i + 12);
    body = i + 16;
  }
  if (size < body - i || i + size > end) return null;
  // the type's four bytes read one by one, as ascii() would, without its copy: a walk may meet millions of boxes
  return { type: String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]), body, end: i + size };
}

/**
 * The boxes that fill the range from `start` to `end`, in order, one at a time; null in their place when one of them
 * does not lie whole in it, and the walk ends there. They are not kept: a file of 40 MB holds millions of boxes of 8
 * bytes, and the walk holds no more than the one it is at.
 * @param {Uint8Array} b
 * @param {number} start
 * @param {number} end
 * @returns {Generator<Box | null, void>}
 */
function* children(b, start, end) {
  for (let i = start; i < end; ) {
    const box = boxAt(b, i, end);
    yield box;
    if (!box) return;
    i = box.end;
  }
}

/**
 * The first top level box of type `type`; null when the bytes end before it, or when it or a box before it does not lie
 * whole in them. The walk stops at that box: the boxes after it are never read (in an AVIF that is mostly the picture
 * data, mdat, which the first HEAD_BYTES often cut).
 * @param {Uint8Array} b
 * @param {string} type
 */
function topLevel(b, type) {
  let i = 0;
  while (i < b.length) {
    const box = boxAt(b, i, b.length);
    if (!box || box.type === type) return box;
    i = box.end;
  }
  return null;
}

/**
 * Whether the bytes start with a file type box (ftyp) that names AVIF: its major brand or one of its compatible brands
 * is avif (a still picture) or avis (an image sequence).
 * @param {Uint8Array} b
 */
function isAvif(b) {
  const ftyp = boxAt(b, 0, b.length);
  // the major brand and the minor version (4 bytes each), then the compatible brands to the end of the box
  if (!ftyp || ftyp.type !== 'ftyp' || ftyp.body + 8 > ftyp.end) return false;
  const brands = [ascii(b, ftyp.body, 4)];
  for (let i = ftyp.body + 8; i + 4 <= ftyp.end; i += 4) brands.push(ascii(b, i, 4));
  return brands.includes('avif') || brands.includes('avis');
}

/**
 * An AVIF's size as shown, from the boxes HEIF uses for a still picture. The walk goes through the top level boxes to
 * meta and reads nothing after it; in meta it reads pitm, which names the primary item, and iprp, whose ipco holds the
 * properties and whose ipma boxes assign them to items. Every box it reads must lie whole in the bytes and in the box
 * around it, and pitm and ipma must be of version 0 or 1; otherwise the size is null, never a guess. An image sequence
 * (avis) whose meta names no primary item gives null too: the size of its frames is in its tracks (moov), which are
 * not read.
 * @param {Uint8Array} b
 */
function avif(b) {
  const meta = topLevel(b, 'meta');
  if (!meta) return null;
  const properties = primaryProperties(b, meta);
  if (!properties) return null;
  const size = shownSize(b, properties);
  return size ? sized('avif', size.width, size.height) : null;
}

/**
 * The property boxes assigned to the primary item, in the order its ipma entry lists them. null when a box in meta,
 * iprp or ipco is not whole, when pitm, iprp or ipco is missing, when the item has no entry or more than one (HEIF
 * names an item once across its ipma boxes), or when an index points past the properties in ipco, which are counted
 * from 1. Index 0 stands for no property. Every box and every ipma entry is read, but only what the size needs is
 * kept (the first pitm, iprp and ipco, the item's indexes, the properties up to the highest of them), so a file of
 * millions of boxes or entries needs no more memory than a small one.
 * @param {Uint8Array} b
 * @param {Box} meta
 * @returns {Box[] | null}
 */
function primaryProperties(b, meta) {
  /** @type {Box | undefined} */
  let pitm;
  /** @type {Box | undefined} */
  let iprp;
  // meta is a full box: its boxes start after the version and the flags
  for (const box of children(b, meta.body + 4, meta.end)) {
    if (!box) return null;
    if (box.type === 'pitm') pitm ??= box;
    else if (box.type === 'iprp') iprp ??= box;
  }
  if (!pitm || !iprp) return null;
  const item = primaryItem(b, pitm);
  if (item === null) return null;
  /** @type {Box | undefined} */
  let ipco;
  // the item's entries across the ipma boxes: how many, and the indexes of the first
  let entries = 0;
  /** @type {number[]} */
  let indexes = [];
  for (const box of children(b, iprp.body, iprp.end)) {
    if (!box) return null;
    if (box.type === 'ipco') ipco ??= box;
    else if (box.type === 'ipma') {
      const found = ipmaEntries(b, box, item);
      if (!found) return null;
      if (entries === 0 && found.count > 0) indexes = found.indexes;
      entries += found.count;
    }
  }
  if (!ipco || entries !== 1) return null;
  // an index has at most 15 bits, so no more than 32,767 properties are kept
  const highest = Math.max(0, ...indexes);
  /** @type {Box[]} the properties up to the highest index */
  const properties = [];
  let count = 0;
  for (const box of children(b, ipco.body, ipco.end)) {
    if (!box) return null;
    if (++count <= highest) properties.push(box);
  }
  /** @type {Box[]} */
  const assigned = [];
  for (const index of indexes) {
    if (index > count) return null;
    if (index > 0) assigned.push(properties[index - 1]);
  }
  return assigned;
}

/**
 * The primary item's id from a pitm box (a full box): 16 bits in version 0, 32 bits in version 1. null for a box cut
 * short or of another version.
 * @param {Uint8Array} b
 * @param {Box} pitm
 */
function primaryItem(b, pitm) {
  if (pitm.body + 4 > pitm.end) return null;
  const version = b[pitm.body];
  if (version === 0 && pitm.body + 6 <= pitm.end) return u16be(b, pitm.body + 4);
  if (version === 1 && pitm.body + 8 <= pitm.end) return u32be(b, pitm.body + 4);
  return null;
}

/**
 * The entries of an ipma box (a full box) for one item: how many entries name it, and the property indexes the first
 * of them assigns, in order. Each entry is an item and its indexes; the item's id has 16 bits in version 0 and 32 bits
 * in version 1. Each index follows a bit that marks the property as essential, which the size does not need: 15 bits
 * in two bytes with flag 1, else 7 bits in one byte. Every entry is read; only the item's indexes are kept. null for a
 * box cut short or of another version.
 * @param {Uint8Array} b
 * @param {Box} ipma
 * @param {number} item
 * @returns { { count: number, indexes: number[] } | null }
 */
function ipmaEntries(b, ipma, item) {
  if (ipma.body + 8 > ipma.end) return null;
  const version = b[ipma.body];
  if (version !== 0 && version !== 1) return null;
  const idBytes = version === 0 ? 2 : 4;
  const wide = (b[ipma.body + 3] & 1) === 1;
  const indexBytes = wide ? 2 : 1;
  let count = 0;
  /** @type {number[]} */
  const indexes = [];
  let i = ipma.body + 8;
  // the count is read from the file; each entry is checked against the box's end, so a false count ends there
  for (let n = u32be(b, ipma.body + 4); n > 0; n--) {
    if (i + idBytes + 1 > ipma.end) return null;
    const id = version === 0 ? u16be(b, i) : u32be(b, i);
    const assigned = b[i + idBytes];
    i += idBytes + 1;
    if (i + assigned * indexBytes > ipma.end) return null;
    if (id === item && count++ === 0) {
      for (let k = 0; k < assigned; k++) indexes.push(wide ? u16be(b, i + 2 * k) & 0x7fff : b[i + k] & 0x7f);
    }
    i += assigned * indexBytes;
  }
  return { count, indexes };
}

/**
 * The primary item's size as shown, from its properties. Its ispe gives the size the decoder makes; then clap and irot
 * change it in the order the item lists them (MIAF, which AVIF follows, puts clap first). A clap crops it to the clap's
 * width and height; an irot by 90 or 270 degrees swaps the two. imir, a mirror, keeps the size. null without exactly
 * one ispe, for a box cut short, or for a clap whose width or height is no whole number of pixels within the size it
 * crops.
 * @param {Uint8Array} b
 * @param {Box[]} properties
 * @returns { { width: number, height: number } | null }
 */
function shownSize(b, properties) {
  const ispe = properties.filter((p) => p.type === 'ispe');
  // ispe is a full box: the width and the height (32 bits each) follow the version and the flags
  if (ispe.length !== 1 || ispe[0].body + 12 > ispe[0].end) return null;
  let width = u32be(b, ispe[0].body + 4);
  let height = u32be(b, ispe[0].body + 8);
  for (const p of properties) {
    if (p.type === 'clap') {
      // eight 32-bit numbers: the width and the height as fractions (numerator, denominator), then the offset of the
      // crop's centre, which the size does not need
      if (p.body + 32 > p.end) return null;
      const w = whole(u32be(b, p.body), u32be(b, p.body + 4));
      const h = whole(u32be(b, p.body + 8), u32be(b, p.body + 12));
      if (w === null || h === null || w > width || h > height) return null;
      width = w;
      height = h;
    } else if (p.type === 'irot') {
      if (p.body + 1 > p.end) return null;
      // the low two bits: the angle in steps of 90 degrees anticlockwise
      const angle = b[p.body] & 3;
      if (angle === 1 || angle === 3) [width, height] = [height, width];
    }
  }
  return { width, height };
}

/** n / d when that is a whole number, else null. @param {number} n @param {number} d */
const whole = (n, d) => (d > 0 && n % d === 0 ? n / d : null);

/**
 * Whether pictureInfo needs the whole file: the first bytes end before the file does, the file is within
 * LIMITS.maxBytes, and the rest of it may change what they say. That is so for:
 * - a JPEG or an AVIF that gives no size yet. A JPEG's metadata (Exif, an embedded preview, an ICC profile) may fill
 *   more than HEAD_BYTES before its size is written, and an AVIF may put its meta box after its picture data (mdat)
 *   or end meta past HEAD_BYTES. Such a file that gives no size for another reason (an AVIF image sequence without a
 *   primary item, say) is read whole as well, and then refused as not a picture.
 * - a PNG whose first bytes end before IEND without an eXIf that asks for a quarter turn, as those of a PNG larger
 *   than HEAD_BYTES do as a rule; and a WebP whose VP8X flags announce Exif data and whose first bytes end before the
 *   RIFF end without an EXIF chunk that asks for one (the EXIF chunk comes after the picture data). Either is read
 *   whole to find whether it is marked turnInDoubt.
 * @param {Uint8Array} head the first bytes read
 * @param {number} size the file's length
 */
export function needsWholeFile(head, size) {
  return size <= LIMITS.maxBytes && head.length < size && !reading(head).settled;
}

/**
 * The refusal for a file, or its size as shown. `bytes` are its first bytes (HEAD_BYTES, or all of them where
 * needsWholeFile says so), `size` its length.
 * @param { { size: number, bytes: Uint8Array } } file
 * @returns {PictureInfo}
 */
export function checkPicture({ size, bytes }) {
  if (size > LIMITS.maxBytes) throw new Refused('too-large');
  const info = pictureInfo(bytes);
  if (!info) throw new Refused('not-a-picture');
  if (Math.max(info.width, info.height) > LIMITS.maxSide) throw new Refused('too-long');
  return info;
}

/**
 * The size of the working copy: the picture's own, or scaled down to at most LIMITS.workPixels, keeping its shape.
 * @param { { width: number, height: number } } size the picture's size as shown
 */
export function workSize({ width, height }) {
  const k = Math.min(1, Math.sqrt(LIMITS.workPixels / (width * height)));
  if (k === 1) return { width, height };
  return { width: Math.max(1, Math.floor(width * k)), height: Math.max(1, Math.floor(height * k)) };
}
