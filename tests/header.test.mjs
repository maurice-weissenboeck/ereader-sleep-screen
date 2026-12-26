// Three parts of the header reader (src/header.mjs).
// AVIF: the size as shown is the primary item's, found by walking the file's boxes, and a file whose boxes do not give
// it whole gives null. Real files come from sharp (libheif), in several sizes and in all eight Exif orientations,
// which sharp writes as irot and imir; every other case is a box tree built here, so that it reads as the file it
// stands for, among them files of millions of boxes, read in a process with a small heap.
// A JPEG with more than one APP1 segment: the first Exif segment's orientation, held against sharp.
// The Exif orientation of WebP and PNG: the stored size, marked turnInDoubt exactly where an Exif block in an EXIF
// (WebP) or eXIf (PNG) chunk asks for a quarter turn, wherever the chunk lies, and needsWholeFile for a file whose
// first bytes end before that is settled. Real files come from sharp in all eight orientations and are held against
// the command's decoder (cli/decode.mjs); every other case is a file built here from its chunks.
// The rest of the header (JPEG, GIF, the refusals) is covered by engine.test.mjs and cli-decode.test.mjs.
// Run: npm test, which runs the files one after the other.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';

import { decode } from '../cli/decode.mjs';
import { HEAD_BYTES, LIMITS, checkPicture, needsWholeFile, pictureInfo } from '../src/index.mjs';

/** @typedef {number[]} Bytes byte values, in order */

/** `value` as `n` bytes, big-endian. @param {number} value @param {number} n @returns {Bytes} */
const be = (value, n) => Array.from({ length: n }, (_, k) => Math.floor(value / 256 ** (n - 1 - k)) % 256);
/** `value` as `n` bytes, little-endian. @param {number} value @param {number} n @returns {Bytes} */
const le = (value, n) => be(value, n).reverse();
const u16 = (/** @type {number} */ v) => be(v, 2);
const u32 = (/** @type {number} */ v) => be(v, 4);
const text = (/** @type {string} */ s) => [...s].map((c) => c.charCodeAt(0));

/**
 * A box: its size (32 bits, counting the whole box), its type, then its content.
 * @param {string} type
 * @param {...(number | Bytes)} content
 * @returns {Bytes}
 */
function box(type, ...content) {
  const body = content.flat();
  return [...u32(8 + body.length), ...text(type), ...body];
}

/**
 * A box whose size field is 1: a 64-bit size of the whole box follows the type.
 * @param {string} type
 * @param {...(number | Bytes)} content
 * @returns {Bytes}
 */
function largeBox(type, ...content) {
  const body = content.flat();
  return [...u32(1), ...text(type), ...be(16 + body.length, 8), ...body];
}

/**
 * A full box: its content starts with a version (one byte) and flags (three bytes).
 * @param {string} type
 * @param {number} version
 * @param {number} flags
 * @param {...(number | Bytes)} content
 */
const fullBox = (type, version, flags, ...content) => box(type, version, be(flags, 3), ...content);

/**
 * The file type box: the major brand, the minor version 0, then the compatible brands.
 * @param {string} major
 * @param {...string} compatible
 */
const ftyp = (major, ...compatible) => box('ftyp', text(major), u32(0), ...compatible.map(text));
const meta = (/** @type {Bytes[]} */ ...boxes) => fullBox('meta', 0, 0, ...boxes);
/** The primary item: its id in 16 bits (version 0) or 32 bits (version 1). */
const pitm = (/** @type {number} */ item, version = 0) => fullBox('pitm', version, 0, version === 0 ? u16(item) : u32(item));
const iprp = (/** @type {Bytes[]} */ ...boxes) => box('iprp', ...boxes);
const ipco = (/** @type {Bytes[]} */ ...properties) => box('ipco', ...properties);
/**
 * ipma: each entry is an item and the indexes of its properties in ipco, counted from 1; with flag 1 each index takes
 * two bytes. An index may carry the essential bit (0x80 in one byte, 0x8000 in two).
 * @param {number} version
 * @param {number} flags
 * @param {...[number, number[]]} entries
 */
const ipma = (version, flags, ...entries) =>
  fullBox('ipma', version, flags, u32(entries.length), ...entries.map(([item, indexes]) => [...(version === 0 ? u16(item) : u32(item)), indexes.length, ...indexes.flatMap((k) => (flags & 1 ? u16(k) : [k]))]));
const ispe = (/** @type {number} */ width, /** @type {number} */ height) => fullBox('ispe', 0, 0, u32(width), u32(height));
/** The rotation: the angle in steps of 90 degrees anticlockwise. */
const irot = (/** @type {number} */ angle) => box('irot', angle);
/** The clean aperture: width and height as [numerator, denominator], centred (both offsets 0). */
const clap = (/** @type {number[]} */ [wn, wd], /** @type {number[]} */ [hn, hd]) => box('clap', u32(wn), u32(wd), u32(hn), u32(hd), u32(0), u32(1), u32(0), u32(1));
/** A codec configuration, a property the size does not read. */
const av1C = () => box('av1C', [0x81, 0x20, 0x02, 0x00]);

/** What pictureInfo reads from a file made of these boxes. @param {...Bytes} boxes */
const info = (...boxes) => pictureInfo(new Uint8Array(boxes.flat()));
/** The answer for an AVIF of `width` x `height` as shown. */
const avif = (/** @type {number} */ width, /** @type {number} */ height) => ({ type: 'avif', width, height });

/** A still picture of 1920 x 1080 with the usual brands, its properties assigned by `entry` (item 1 is primary). */
const still = (/** @type {Bytes} */ entry = ipma(0, 0, [1, [0x81, 2]])) => [
  ftyp('avif', 'mif1', 'miaf'),
  meta(
    pitm(1),
    iprp(ipco(av1C(), ispe(1920, 1080)), entry),
  ),
];

/**
 * The top level boxes of a file: type, start and end (32-bit sizes only, as sharp writes them).
 * @param {Uint8Array} bytes
 */
function topBoxes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const boxes = [];
  for (let i = 0; i + 8 <= bytes.length; i += view.getUint32(i)) {
    boxes.push({ type: String.fromCharCode(...bytes.subarray(i + 4, i + 8)), start: i, end: i + view.getUint32(i) });
  }
  return boxes;
}

/** An AVIF made by sharp from a flat grey picture of `width` x `height`, with an Exif orientation when given. */
async function sharpAvif(/** @type {number} */ width, /** @type {number} */ height, /** @type {number | undefined} */ orientation = undefined) {
  const image = sharp(new Uint8Array(width * height * 3).fill(120), { raw: { width, height, channels: 3 } });
  const withOrientation = orientation === undefined ? image : image.withMetadata({ orientation });
  return new Uint8Array(await withOrientation.avif({ effort: 0 }).toBuffer());
}

describe('real AVIF files, made by sharp', () => {
  test('the size of files in several sizes', async () => {
    for (const [width, height] of [[1, 1], [37, 23], [23, 37], [640, 1], [1, 480], [1000, 750]]) {
      assert.deepEqual(pictureInfo(await sharpAvif(width, height)), avif(width, height), `${width} x ${height}`);
    }
  });

  test('the size as shown for all eight orientations: irot 1 and 3 swap it, irot 2 and imir do not', async () => {
    for (let orientation = 1; orientation <= 8; orientation++) {
      const bytes = await sharpAvif(40, 20, orientation);
      const shown = orientation >= 5 ? avif(20, 40) : avif(40, 20);
      assert.deepEqual(pictureInfo(bytes), shown, `orientation ${orientation}`);
      // libheif, which decodes it, reports the same size
      const metadata = await sharp(bytes).metadata();
      assert.deepEqual([metadata.width, metadata.height], [shown.width, shown.height], `orientation ${orientation}`);
    }
  });

  test('the brands: mif1 as the major brand with avif among the compatible ones is an AVIF; without avif it is not', async () => {
    const bytes = await sharpAvif(37, 23);
    assert.equal(String.fromCharCode(...bytes.subarray(8, 12)), 'avif');
    assert.equal(String.fromCharCode(...bytes.subarray(16, 28)), 'mif1avifmiaf');
    const mif1 = bytes.slice();
    mif1.set(text('mif1'), 8);
    assert.deepEqual(pictureInfo(mif1), avif(37, 23));
    // the same boxes under the brands of a HEIC file
    const heic = mif1.slice();
    heic.set(text('heic'), 20);
    assert.equal(pictureInfo(heic), null);
  });

  test('the first bytes give the size as soon as they hold meta whole, whatever follows; before that, null', async () => {
    const bytes = await sharpAvif(37, 23);
    const metaBox = topBoxes(bytes).find((b) => b.type === 'meta');
    assert.ok(metaBox && metaBox.end < bytes.length, 'mdat follows meta');
    for (let n = 0; n <= bytes.length; n++) {
      assert.deepEqual(pictureInfo(bytes.subarray(0, n)), n >= metaBox.end ? avif(37, 23) : null, `${n} bytes`);
    }
  });

  test('meta behind more than HEAD_BYTES of picture data: the file is read whole, then gives the size', async () => {
    // the boxes of a real file with mdat moved before meta; the header reads no offsets into mdat, so they may be stale
    const bytes = await sharpAvif(37, 23);
    const [fileType, metaBox] = ['ftyp', 'meta'].map((type) => topBoxes(bytes).find((b) => b.type === type));
    assert.ok(fileType && metaBox);
    const data = box('mdat', new Array(HEAD_BYTES).fill(0));
    for (const mdat of [data, largeBox('mdat', new Array(HEAD_BYTES).fill(0))]) {
      const file = new Uint8Array([...bytes.subarray(fileType.start, fileType.end), ...mdat, ...bytes.subarray(metaBox.start, metaBox.end)]);
      const head = file.subarray(0, HEAD_BYTES);
      assert.equal(pictureInfo(head), null);
      assert.equal(needsWholeFile(head, file.length), true);
      assert.deepEqual(pictureInfo(file), avif(37, 23));
      // not when the file is read whole already, or is larger than the page takes
      assert.equal(needsWholeFile(file, file.length), false);
      assert.equal(needsWholeFile(head, LIMITS.maxBytes + 1), false);
    }
    // not for an AVIF whose first bytes hold meta whole, nor for a HEIC
    assert.equal(needsWholeFile(bytes.subarray(0, metaBox.end), bytes.length), false);
    const heic = [ftyp('heic', 'mif1', 'heic'), box('mdat', 0)].flat();
    assert.equal(needsWholeFile(new Uint8Array(heic), 5000), false);
  });
});

describe('box trees built here', () => {
  test('a still picture: the size of the primary item', () => {
    assert.deepEqual(info(...still()), avif(1920, 1080));
  });

  test('the brands: the major one or any compatible one is avif or avis; other files that start with ftyp are not read', () => {
    const rest = still().slice(1);
    assert.deepEqual(info(ftyp('mif1', 'mif1', 'miaf', 'avif'), ...rest), avif(1920, 1080));
    assert.deepEqual(info(ftyp('mif1', 'avis'), ...rest), avif(1920, 1080));
    assert.deepEqual(info(ftyp('avis', 'msf1', 'mif1'), ...rest), avif(1920, 1080));
    assert.equal(info(ftyp('mif1', 'mif1', 'heic'), ...rest), null);
    assert.equal(info(ftyp('isom', 'mp41'), ...rest), null);
    // the minor version is no brand, even when its bytes spell avif
    assert.equal(info(box('ftyp', text('mif1'), text('avif'), text('heic')), ...rest), null);
  });

  test('an image sequence without meta: null, its frames are described in tracks the header does not read', () => {
    assert.equal(info(ftyp('avis', 'msf1', 'miaf'), box('moov', box('mvhd', u32(0))), box('mdat', 0)), null);
  });

  test("a thumbnail item whose ispe comes first in ipco: the primary item's ispe counts, whichever item pitm names", () => {
    const tree = (/** @type {number} */ primary) => [
      ftyp('avif', 'mif1'),
      meta(
        pitm(primary),
        iprp(
          ipco(ispe(160, 120), av1C(), ispe(4000, 3000)),
          ipma(0, 0, [1, [2, 3]], [2, [2, 1]]),
        ),
      ),
    ];
    assert.deepEqual(info(...tree(1)), avif(4000, 3000));
    assert.deepEqual(info(...tree(2)), avif(160, 120));
  });

  test('irot: angle 1 and 3 swap width and height, 0 and 2 do not; the reserved bits above the angle are ignored', () => {
    const turned = (/** @type {number} */ angle) => info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispe(4000, 3000), irot(angle)), ipma(0, 0, [1, [1, 0x82]]))));
    assert.deepEqual(turned(0), avif(4000, 3000));
    assert.deepEqual(turned(1), avif(3000, 4000));
    assert.deepEqual(turned(2), avif(4000, 3000));
    assert.deepEqual(turned(3), avif(3000, 4000));
    assert.deepEqual(turned(0xfc | 1), avif(3000, 4000));
    // an irot of another item does not turn the primary one
    const other = info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispe(4000, 3000), irot(1)), ipma(0, 0, [1, [1]], [2, [1, 2]]))));
    assert.deepEqual(other, avif(4000, 3000));
  });

  test('clap: the cropped size when width and height are whole numbers within the picture, otherwise null', () => {
    const cropped = (/** @type {Bytes[]} */ ...transforms) =>
      info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispe(4000, 3000), ...transforms), ipma(0, 0, [1, [1, ...transforms.map((_, k) => 0x80 | (k + 2))]]))));
    assert.deepEqual(cropped(clap([3000, 1], [2000, 1])), avif(3000, 2000));
    assert.deepEqual(cropped(clap([6000, 2], [4000, 2])), avif(3000, 2000));
    assert.deepEqual(cropped(clap([4000, 1], [3000, 1])), avif(4000, 3000));
    assert.equal(cropped(clap([3001, 2], [2000, 1])), null);
    assert.equal(cropped(clap([3000, 1], [4001, 2])), null);
    assert.equal(cropped(clap([3000, 0], [2000, 1])), null);
    assert.equal(cropped(clap([4001, 1], [3000, 1])), null);
    assert.equal(cropped(clap([0, 1], [3000, 1])), null);
    // in the order the item lists them: crop, then turn; or turn, then crop the turned picture
    assert.deepEqual(cropped(clap([3000, 1], [2000, 1]), irot(1)), avif(2000, 3000));
    assert.deepEqual(cropped(irot(1), clap([2000, 1], [3000, 1])), avif(2000, 3000));
    assert.equal(cropped(irot(1), clap([4000, 1], [3000, 1])), null);
    // a clap cut short
    assert.equal(cropped(box('clap', u32(3000), u32(1), u32(2000), u32(1))), null);
  });

  test('the bytes ispe inside the content of other boxes, before the real one, are not taken for the box', () => {
    const decoy = [...text('ispe'), ...u32(0), ...u32(9999), ...u32(9999)];
    const tree = [
      ftyp('avif', 'mif1'),
      box('free', decoy),
      meta(
        fullBox('hdlr', 0, 0, u32(0), text('pict'), u32(0), u32(0), u32(0), decoy, 0),
        pitm(1),
        iprp(ipco(av1C(), ispe(1920, 1080)), ipma(0, 0, [1, [1, 2]])),
      ),
    ];
    assert.deepEqual(info(...tree), avif(1920, 1080));
  });

  test('a truncated meta gives null: cut anywhere before its end, or declared longer than the file', () => {
    const file = still().flat();
    for (let n = 0; n < file.length; n++) assert.equal(pictureInfo(new Uint8Array(file.slice(0, n))), null, `${n} bytes`);
    const long = [ftyp('avif'), [...u32(1000), ...text('meta'), ...still()[1].slice(8)]];
    assert.equal(info(...long), null);
  });

  test('a box inside meta that runs past the box around it gives null', () => {
    const ispeTooLong = [...u32(40), ...text('ispe'), 0, 0, 0, 0, ...u32(1920), ...u32(1080)];
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispeTooLong), ipma(0, 0, [1, [1]])))), null);
  });

  test('no pitm, no entry for the primary item, no ispe, two of them, an index past ipco: null', () => {
    const properties = ipco(av1C(), ispe(1920, 1080));
    assert.equal(info(ftyp('avif'), meta(iprp(properties, ipma(0, 0, [1, [1, 2]])))), null);
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(properties, ipma(0, 0, [2, [1, 2]])))), null);
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(properties, ipma(0, 0, [1, [1]])))), null);
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispe(1920, 1080), ispe(960, 540)), ipma(0, 0, [1, [1, 2]])))), null);
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(properties, ipma(0, 0, [1, [2, 3]])))), null);
    // no iprp, or no ipco in it
    assert.equal(info(ftyp('avif'), meta(pitm(1))), null);
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(ipma(0, 0, [1, [1]])))), null);
    // index 0 stands for no property
    assert.deepEqual(info(ftyp('avif'), meta(pitm(1), iprp(properties, ipma(0, 0, [1, [0, 2]])))), avif(1920, 1080));
  });

  test('ipma versions 0 and 1, each with 7-bit and 15-bit indexes, the essential bit set or not', () => {
    for (const version of [0, 1]) {
      for (const flags of [0, 1]) {
        const essential = flags & 1 ? 0x8000 : 0x80;
        assert.deepEqual(info(...still(ipma(version, flags, [1, [1, 2]]))), avif(1920, 1080), `version ${version}, flags ${flags}`);
        assert.deepEqual(info(...still(ipma(version, flags, [1, [essential | 1, essential | 2]]))), avif(1920, 1080), `version ${version}, flags ${flags}, essential`);
      }
    }
    // an index above 127 needs flag 1
    const many = Array.from({ length: 200 }, () => av1C());
    assert.deepEqual(info(ftyp('avif'), meta(pitm(1), iprp(ipco(...many, ispe(64, 48)), ipma(0, 1, [1, [201]])))), avif(64, 48));
    // an item id above 16 bits: pitm and ipma in version 1
    assert.deepEqual(info(ftyp('avif'), meta(pitm(70000, 1), iprp(ipco(ispe(64, 48)), ipma(1, 0, [70000, [1]])))), avif(64, 48));
    // the item's entry in a second ipma box, as HEIF allows for another version or flags
    assert.deepEqual(info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispe(64, 48)), ipma(0, 0, [2, [1]]), ipma(1, 1, [1, [1]])))), avif(64, 48));
    // the item named in two ipma boxes, which HEIF does not allow
    assert.equal(info(ftyp('avif'), meta(pitm(1), iprp(ipco(ispe(64, 48)), ipma(0, 0, [1, [1]]), ipma(1, 1, [1, [1]])))), null);
  });

  test('versions this does not read, and an entry count above the entries: null', () => {
    assert.equal(info(...still(ipma(2, 0, [1, [1, 2]]))), null);
    assert.equal(info(ftyp('avif'), meta(pitm(1, 2), iprp(ipco(ispe(64, 48)), ipma(0, 0, [1, [1]])))), null);
    const counted = ipma(0, 0, [1, [1, 2]]);
    counted.splice(12, 4, ...u32(0xffffffff));
    assert.equal(info(...still(counted)), null);
  });

  test('a box size of 0 (to the end of the file): null where the walk meets it, harmless after meta', () => {
    const rest = still().slice(1);
    assert.equal(info(ftyp('avif'), [...u32(0), ...text('free'), 1, 2, 3], ...rest), null);
    assert.equal(info(ftyp('avif'), [...u32(0), ...still()[1].slice(4)]), null);
    assert.deepEqual(info(...still(), [...u32(0), ...text('mdat'), 1, 2, 3]), avif(1920, 1080));
    // and a size below the 8 bytes of a box's own header
    assert.equal(info(ftyp('avif'), [...u32(4), ...text('free')], ...rest), null);
  });

  test('a 64-bit size (size field 1): read and skipped like a 32-bit one; past the bytes or below its header, null', () => {
    const rest = still().slice(1);
    assert.deepEqual(info(ftyp('avif'), largeBox('free', 1, 2, 3), ...rest), avif(1920, 1080));
    assert.deepEqual(info(ftyp('avif'), largeBox('meta', 0, 0, 0, 0, pitm(1), iprp(ipco(ispe(64, 48)), ipma(0, 0, [1, [1]])))), avif(64, 48));
    assert.equal(info(ftyp('avif'), [...u32(1), ...text('free'), ...be(2 ** 40, 8)], ...rest), null);
    assert.equal(info(ftyp('avif'), [...u32(1), ...text('free'), ...be(2 ** 32 + 40, 8)], ...rest), null);
    assert.equal(info(ftyp('avif'), [...u32(1), ...text('free'), ...be(8, 8)], ...rest), null);
    // the 64-bit size cut off by the end of the bytes
    assert.equal(info(ftyp('avif'), [...u32(1), ...text('free'), 0, 0]), null);
  });

  test('millions of entries or boxes within the 40 MB limit: the answer in a process with 256 MB of heap', () => {
    // The code audit of 2026-12-15 (F4-2): the walk kept every box and every ipma entry, about 30 times the file, and
    // a file just under LIMITS.maxBytes stopped such a process with a fatal out-of-memory error. Each file is built in
    // the child: ftyp, then meta with pitm (item 1) and iprp, whose ipco holds ispe (100 x 50) and whose ipma gives
    // item 1 that property; the rest of the 40 MB is one of: entries of other items in that ipma (3 bytes each), empty
    // ipma boxes in iprp (16 bytes each), free boxes in ipco (8 bytes each) or in meta (8 bytes each).
    const engine = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'index.mjs')).href;
    for (const filler of ['ipma entries', 'ipma boxes', 'ipco boxes', 'meta boxes']) {
      const code = `
        import { LIMITS, checkPicture } from ${JSON.stringify(engine)};
        const file = new Uint8Array(LIMITS.maxBytes - 4096);
        // what the filler leaves free for the boxes after it
        const room = (size) => Math.floor((file.length - at - 64) / size);
        let at = 0;
        const u32 = (v) => { file[at++] = v >>> 24; file[at++] = (v >>> 16) & 255; file[at++] = (v >>> 8) & 255; file[at++] = v & 255; };
        const text = (s) => { for (const c of s) file[at++] = c.charCodeAt(0); };
        const open = (type) => { const start = at; u32(0); text(type); return start; };
        const close = (start) => { const end = at; at = start; u32(end - start); at = end; };
        const frees = (n) => { for (let k = 0; k < n; k++) { u32(8); text('free'); } };
        const filler = ${JSON.stringify(filler)};
        const ftyp = open('ftyp'); text('avif'); u32(0); text('mif1'); text('avif'); close(ftyp);
        const meta = open('meta'); u32(0);
        const pitm = open('pitm'); u32(0); file[at++] = 0; file[at++] = 1; close(pitm);
        const iprp = open('iprp');
        const ipco = open('ipco');
        const ispe = open('ispe'); u32(0); u32(100); u32(50); close(ispe);
        if (filler === 'ipco boxes') frees(room(8));
        close(ipco);
        const ipma = open('ipma'); u32(0);
        const others = filler === 'ipma entries' ? room(3) : 0;
        u32(others + 1);
        for (let k = 0; k < others; k++) { file[at++] = 0; file[at++] = 2; file[at++] = 0; }
        file[at++] = 0; file[at++] = 1; file[at++] = 1; file[at++] = 1;
        close(ipma);
        if (filler === 'ipma boxes') for (let n = room(16); n > 0; n--) { const empty = open('ipma'); u32(0); u32(0); close(empty); }
        close(iprp);
        if (filler === 'meta boxes') frees(room(8));
        close(meta);
        const bytes = file.subarray(0, at);
        console.log(JSON.stringify({ size: bytes.length, info: checkPicture({ size: bytes.length, bytes }) }));
      `;
      const child = spawnSync(process.execPath, ['--max-old-space-size=256', '--input-type=module', '--eval', code], { encoding: 'utf8', timeout: 60_000 });
      assert.equal(child.status, 0, `${filler}: ${child.signal ?? ''} ${child.stderr.slice(-400)}`);
      const { size, info: answer } = JSON.parse(child.stdout);
      assert.ok(size > LIMITS.maxBytes - 4096 - 100 && size <= LIMITS.maxBytes, `${filler}: ${size} bytes`);
      assert.deepEqual(answer, avif(100, 50), filler);
    }
  });
});

/**
 * An Exif block: a TIFF header in the byte order `order` (II little-endian, MM big-endian) and IFD0 with one entry, a
 * SHORT of tag `tag` (the orientation, 0x0112, unless given) whose value is `value`. With `prefix`, the six bytes
 * "Exif\0\0" that start a JPEG's Exif segment come first.
 * @param {number} value
 * @param { { order?: 'II' | 'MM', prefix?: boolean, tag?: number } } [options]
 * @returns {Bytes}
 */
function exif(value, { order = 'MM', prefix = false, tag = 0x0112 } = {}) {
  const n = order === 'II' ? le : be;
  // the header (IFD0 at 8), the count of entries, the entry (tag, type 3, count 1, the value in its first two of four
  // bytes), the offset of the next IFD (0: none)
  const block = [...text(order), ...n(42, 2), ...n(8, 4), ...n(1, 2), ...n(tag, 2), ...n(3, 2), ...n(1, 4), ...n(value, 2), 0, 0, ...n(0, 4)];
  return prefix ? [...text('Exif'), 0, 0, ...block] : block;
}
/** The bytes of an Exif block from `exif` without the prefix that hold its orientation: header, count, entry. */
const ORIENTATION_END = 8 + 2 + 12;

/**
 * A PNG chunk: the length of its data, its type, its data, and the CRC of type and data.
 * @param {string} type
 * @param {...(number | Bytes)} content
 * @returns {Bytes}
 */
function chunk(type, ...content) {
  const typed = [...text(type), ...content.flat()];
  return [...u32(typed.length - 4), ...typed, ...u32(crc32(new Uint8Array(typed)))];
}
/** A PNG of 16 x 8 pixels: the signature, IHDR (8-bit RGB), then these chunks. @param {...Bytes} chunks */
const pngFile = (...chunks) => new Uint8Array([0x89, ...text('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', u32(16), u32(8), 8, 2, 0, 0, 0), ...chunks.flat()]);
/** Where the chunks given to pngFile start: after the signature (8 bytes) and IHDR (25). */
const PNG_CHUNKS = 8 + 25;
/** Picture data, which the header does not read: `n` bytes in an IDAT chunk. */
const idat = (n = 4) => chunk('IDAT', new Array(n).fill(0));
const iend = () => chunk('IEND');

/**
 * A chunk of a WebP: its type, the size of its data (little-endian), its data, padded to an even length.
 * @param {string} type
 * @param {...(number | Bytes)} content
 * @returns {Bytes}
 */
function riff(type, ...content) {
  const data = content.flat();
  return [...text(type), ...le(data.length, 4), ...data, ...(data.length % 2 ? [0] : [])];
}
/**
 * An extended WebP of 16 x 8 pixels (the canvas size of VP8X): the RIFF header, VP8X, then these chunks.
 * @param {boolean} announced the flags of VP8X announce Exif data
 * @param {...Bytes} chunks
 */
function webpFile(announced, ...chunks) {
  const body = [...text('WEBP'), ...riff('VP8X', announced ? 0x08 : 0, 0, 0, 0, le(16 - 1, 3), le(8 - 1, 3)), ...chunks.flat()];
  return new Uint8Array([...text('RIFF'), ...le(body.length, 4), ...body]);
}
/** Where the chunks given to webpFile start: after the RIFF header (12 bytes) and VP8X (18). */
const WEBP_CHUNKS = 12 + 18;
/** Picture data, which the header does not read: `n` bytes in a VP8L chunk. */
const vp8l = (n = 4) => riff('VP8L', new Array(n).fill(0));

/** The answer for a PNG or a WebP of 16 x 8 pixels as stored, marked turnInDoubt or not. */
const stored = (/** @type {'png' | 'webp'} */ type, marked = false) => (marked ? { type, width: 16, height: 8, turnInDoubt: true } : { type, width: 16, height: 8 });

/**
 * A picture of `width` x `height`, black on its left half and white on its right, as sharp writes it in `format` with
 * the Exif orientation `orientation`.
 * @param {'jpeg' | 'png' | 'webp'} format
 * @param {number} orientation
 */
async function sharpFile(format, orientation, width = 16, height = 8) {
  const raw = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) raw.fill(255, (y * width + width / 2) * 3, (y + 1) * width * 3);
  return new Uint8Array(await sharp(raw, { raw: { width, height, channels: 3 } }).withMetadata({ orientation }).toFormat(format).toBuffer());
}

/** The chunks of a PNG in their order, each with its type and its bytes. @param {Uint8Array} bytes */
function pngChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const chunks = [];
  for (let i = 8; i + 8 <= bytes.length; i += 12 + view.getUint32(i)) {
    chunks.push({ type: String.fromCharCode(...bytes.subarray(i + 4, i + 8)), bytes: [...bytes.subarray(i, i + 12 + view.getUint32(i))] });
  }
  return chunks;
}

describe('the Exif orientation of a JPEG with more than one APP1 segment', () => {
  // The code audit of 2026-12-15 (F4-3): the header turned a JPEG when any of its Exif segments asked for a quarter
  // turn, while decoders apply one segment. Chromium (Skia's SkJpegMetadataDecoder: the first APP1 segment that starts
  // with "Exif\0" and holds more than its 6 bytes), Safari (ImageIO, read on macOS) and sharp take the first Exif
  // segment, also when it holds no orientation; an APP1 segment of another kind (XMP) before it does not count.
  /** An APP1 segment holding `data`. @param {...(number | Bytes)} data @returns {Bytes} */
  const app1 = (...data) => [0xff, 0xe1, ...u16(data.flat().length + 2), ...data.flat()];
  /** A JPEG of 60 x 20 pixels by sharp, with these APP1 segments right after its start. @param {...Bytes} segments */
  async function jpegWith(...segments) {
    const plain = await sharp({ create: { width: 60, height: 20, channels: 3, background: '#888888' } }).jpeg().toBuffer();
    return new Uint8Array([0xff, 0xd8, ...segments.flat(), ...plain.subarray(2)]);
  }
  const orientation = (/** @type {number} */ v) => app1(exif(v, { prefix: true }));
  const xmp = app1(text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"/>'));
  // an Exif segment without an orientation: its one tag is the image width (0x0100)
  const none = app1(exif(60, { prefix: true, tag: 0x0100 }));
  const jpeg = (/** @type {number} */ width, /** @type {number} */ height) => ({ type: 'jpeg', width, height });

  test("the first Exif segment's orientation, as the command's decoder (sharp) applies it", async () => {
    for (const [name, segments, shown] of /** @type {[string, Bytes[], ReturnType<typeof jpeg>][]} */ ([
      ['1 then 6', [orientation(1), orientation(6)], jpeg(60, 20)],
      ['6 then 1', [orientation(6), orientation(1)], jpeg(20, 60)],
      ['8 then 8', [orientation(8), orientation(8)], jpeg(20, 60)],
      ['none then 6', [none, orientation(6)], jpeg(60, 20)],
      ['XMP then 6', [xmp, orientation(6)], jpeg(20, 60)],
      ['XMP, 3, then 6', [xmp, orientation(3), orientation(6)], jpeg(60, 20)],
    ])) {
      const file = await jpegWith(...segments);
      assert.deepEqual(pictureInfo(file), shown, name);
      const { autoOrient } = await sharp(file).metadata();
      assert.deepEqual([autoOrient.width, autoOrient.height], [shown.width, shown.height], `${name}: sharp`);
    }
  });

  test('an Exif segment of nothing but its six bytes "Exif\\0\\0" is passed over, as Chromium and Safari do', async () => {
    // sharp takes that empty segment and applies no orientation; the header follows the browsers, whose decode it sizes
    assert.deepEqual(pictureInfo(await jpegWith(app1(text('Exif'), 0, 0), orientation(6))), jpeg(20, 60));
  });
});

describe('the Exif orientation of WebP and PNG, in files by sharp', () => {
  test('all eight orientations: the stored size, marked turnInDoubt for 5 to 8 only', async () => {
    for (const format of /** @type {const} */ (['webp', 'png'])) {
      for (let orientation = 1; orientation <= 8; orientation++) {
        const bytes = await sharpFile(format, orientation);
        assert.deepEqual(pictureInfo(bytes), stored(format, orientation >= 5), `${format}, orientation ${orientation}`);
        // checkPicture, which the page's worker reads, passes the mark on
        assert.deepEqual(checkPicture({ size: bytes.length, bytes }), stored(format, orientation >= 5), `${format}, orientation ${orientation}`);
      }
    }
  });

  test('a JPEG is never marked: orientation 5 to 8 give the turned size', async () => {
    for (let orientation = 1; orientation <= 8; orientation++) {
      const shown = orientation >= 5 ? { width: 8, height: 16 } : { width: 16, height: 8 };
      assert.deepEqual(pictureInfo(await sharpFile('jpeg', orientation)), { type: 'jpeg', ...shown }, `orientation ${orientation}`);
    }
  });

  test("against the command's decoder, JPEG, WebP and PNG at orientation 1, 3, 6 and 8: the same size, or its sides swapped exactly where the header marks the turn", async () => {
    for (const format of /** @type {const} */ (['jpeg', 'webp', 'png'])) {
      for (const orientation of [1, 3, 6, 8]) {
        const bytes = await sharpFile(format, orientation);
        const info = pictureInfo(bytes);
        const picture = await decode(bytes);
        assert.ok(info && picture.kind === 'picture', `${format}, orientation ${orientation}`);
        const shown = info.turnInDoubt ? [info.height, info.width] : [info.width, info.height];
        assert.deepEqual([picture.width, picture.height], shown, `${format}, orientation ${orientation}`);
      }
    }
  });

  test('where decoders differ: an eXIf after IDAT and an EXIF chunk that VP8X does not announce are marked, and sharp shows them as stored', async () => {
    // sharp's PNG with its eXIf moved from before IDAT to after it
    const chunks = pngChunks(await sharpFile('png', 6));
    const exifChunk = chunks.find((c) => c.type === 'eXIf');
    assert.ok(exifChunk && chunks.indexOf(exifChunk) < chunks.findIndex((c) => c.type === 'IDAT'), 'sharp writes eXIf before IDAT');
    const others = chunks.filter((c) => c !== exifChunk);
    others.splice(others.findLastIndex((c) => c.type === 'IDAT') + 1, 0, exifChunk);
    const after = new Uint8Array([0x89, ...text('PNG'), 0x0d, 0x0a, 0x1a, 0x0a, ...others.flatMap((c) => c.bytes)]);
    // sharp's WebP with the Exif bit of the VP8X flags cleared
    const unannounced = await sharpFile('webp', 6);
    assert.equal(String.fromCharCode(...unannounced.subarray(12, 16)), 'VP8X');
    unannounced[20] &= ~0x08;
    for (const [name, bytes, type] of /** @type {const} */ ([['eXIf after IDAT', after, 'png'], ['EXIF not announced', unannounced, 'webp']])) {
      assert.deepEqual(pictureInfo(bytes), stored(type, true), name);
      const picture = await decode(bytes);
      assert.deepEqual(picture.kind === 'picture' && [picture.width, picture.height], [16, 8], name);
    }
  });
});

describe('the Exif orientation of WebP and PNG, in files built here', () => {
  test('an eXIf before or after IDAT and an announced EXIF chunk, in both byte orders, with or without "Exif\\0\\0": marked for 5 to 8 only', () => {
    for (const order of /** @type {const} */ (['II', 'MM'])) {
      for (const prefix of [false, true]) {
        for (let orientation = 1; orientation <= 8; orientation++) {
          const block = exif(orientation, { order, prefix });
          const name = `${order}, prefix ${prefix}, orientation ${orientation}`;
          assert.deepEqual(pictureInfo(pngFile(chunk('eXIf', block), idat(), iend())), stored('png', orientation >= 5), `PNG, before IDAT, ${name}`);
          assert.deepEqual(pictureInfo(pngFile(idat(), chunk('eXIf', block), iend())), stored('png', orientation >= 5), `PNG, after IDAT, ${name}`);
          assert.deepEqual(pictureInfo(webpFile(true, vp8l(), riff('EXIF', block))), stored('webp', orientation >= 5), `WebP, ${name}`);
        }
      }
    }
    // an eXIf after IEND is no part of the PNG
    assert.deepEqual(pictureInfo(pngFile(idat(), iend(), chunk('eXIf', exif(6)))), stored('png'));
    // any Exif block that asks for a turn marks the file, also after one that does not
    assert.deepEqual(pictureInfo(pngFile(chunk('eXIf', exif(1)), idat(), chunk('eXIf', exif(6)), iend())), stored('png', true));
    assert.deepEqual(pictureInfo(webpFile(true, vp8l(), riff('EXIF', exif(1)), riff('EXIF', exif(6)))), stored('webp', true));
  });

  test('an Exif block without an orientation tag, with its IFD named past its end, without a byte order, or empty: not marked', () => {
    const blocks = [
      exif(6, { tag: 0x010f }),
      [...text('MM'), ...u16(42), ...u32(1000), ...exif(6).slice(8)],
      [...text('XX'), ...exif(6).slice(2)],
      [],
    ];
    for (const [k, block] of blocks.entries()) {
      assert.deepEqual(pictureInfo(pngFile(chunk('eXIf', block), idat(), iend())), stored('png'), `PNG, block ${k}`);
      assert.deepEqual(pictureInfo(webpFile(true, vp8l(), riff('EXIF', block))), stored('webp'), `WebP, block ${k}`);
    }
  });

  test('a PNG cut anywhere: the size once IHDR is in the bytes, the mark once the orientation is; needsWholeFile until IEND or the mark', () => {
    const turned = pngFile(chunk('eXIf', exif(6)), idat(), iend());
    // the eXIf chunk's length and type (8 bytes), then the block up to its orientation
    const markAt = PNG_CHUNKS + 8 + ORIENTATION_END;
    for (let n = 0; n <= turned.length; n++) {
      const head = turned.subarray(0, n);
      assert.deepEqual(pictureInfo(head), n < 24 ? null : stored('png', n >= markAt), `${n} bytes`);
      assert.equal(needsWholeFile(head, turned.length), n >= 24 && n < markAt, `${n} bytes`);
    }
    // without eXIf, IEND settles it once its length and type are in the bytes
    const plain = pngFile(idat(), iend());
    const iendAt = plain.length - 12;
    for (let n = 24; n <= plain.length; n++) {
      assert.deepEqual(pictureInfo(plain.subarray(0, n)), stored('png'), `${n} bytes`);
      assert.equal(needsWholeFile(plain.subarray(0, n), plain.length), n < iendAt + 8, `${n} bytes`);
    }
  });

  test('a WebP cut anywhere: the mark once the orientation is in the bytes; needsWholeFile only while announced Exif data may follow', () => {
    const turned = webpFile(true, vp8l(), riff('EXIF', exif(6)));
    // VP8L (12 bytes), the EXIF chunk's type and size (8 bytes), then the block up to its orientation
    const markAt = WEBP_CHUNKS + 12 + 8 + ORIENTATION_END;
    for (let n = 0; n <= turned.length; n++) {
      const head = turned.subarray(0, n);
      assert.deepEqual(pictureInfo(head), n < 30 ? null : stored('webp', n >= markAt), `${n} bytes`);
      assert.equal(needsWholeFile(head, turned.length), n >= 30 && n < markAt, `${n} bytes`);
    }
    // announced, without a turn: open until the RIFF end, which is the file's end
    const upright = webpFile(true, vp8l(), riff('EXIF', exif(1)));
    for (let n = 30; n < upright.length; n++) assert.equal(needsWholeFile(upright.subarray(0, n), upright.length), true, `${n} bytes`);
    // not announced: marked once the orientation is in the bytes, never read whole for it
    const unannounced = webpFile(false, vp8l(), riff('EXIF', exif(6)));
    for (let n = 30; n <= unannounced.length; n++) {
      assert.deepEqual(pictureInfo(unannounced.subarray(0, n)), stored('webp', n >= markAt), `${n} bytes`);
      assert.equal(needsWholeFile(unannounced.subarray(0, n), unannounced.length), false, `${n} bytes`);
    }
  });

  test('longer than HEAD_BYTES, the Exif chunk behind the first bytes: needsWholeFile, and the whole file is marked', () => {
    const files = /** @type {const} */ ([
      ['png', pngFile(idat(HEAD_BYTES), chunk('eXIf', exif(6)), iend())],
      ['webp', webpFile(true, vp8l(HEAD_BYTES), riff('EXIF', exif(6)))],
    ]);
    for (const [type, file] of files) {
      const head = file.subarray(0, HEAD_BYTES);
      assert.deepEqual(pictureInfo(head), stored(type), type);
      assert.equal(needsWholeFile(head, file.length), true, type);
      assert.deepEqual(pictureInfo(file), stored(type, true), type);
      // not when the file is read whole already, or is larger than the page takes
      assert.equal(needsWholeFile(file, file.length), false, type);
      assert.equal(needsWholeFile(head, LIMITS.maxBytes + 1), false, type);
    }
    // a PNG longer than HEAD_BYTES is read whole also without eXIf: only IEND settles that it has none
    const plain = pngFile(idat(HEAD_BYTES), iend());
    assert.equal(needsWholeFile(plain.subarray(0, HEAD_BYTES), plain.length), true);
    assert.deepEqual(pictureInfo(plain), stored('png'));
    // a WebP whose VP8X does not announce Exif data is not read whole: an EXIF chunk behind its first bytes is not read
    const unannounced = webpFile(false, vp8l(HEAD_BYTES), riff('EXIF', exif(6)));
    assert.equal(needsWholeFile(unannounced.subarray(0, HEAD_BYTES), unannounced.length), false);
    assert.deepEqual(pictureInfo(unannounced.subarray(0, HEAD_BYTES)), stored('webp'));
  });

  test('a length that points past the end, a chunk cut short: the walk stays within the bytes, ends, and reads only what is there', () => {
    // a PNG chunk of length 2^32 - 1 jumps past the bytes: the eXIf after it is not reached, and the file is open
    const far = pngFile([...u32(0xffffffff), ...text('tEXt'), 1, 2, 3], chunk('eXIf', exif(6)), iend());
    assert.deepEqual(pictureInfo(far), stored('png'));
    assert.equal(needsWholeFile(far, far.length + 1), true);
    // an eXIf whose length runs past the bytes is read as far as they go: marked when its orientation is there,
    // open when it is cut before it
    const declared = (/** @type {Bytes} */ data) => pngFile([...u32(1000), ...text('eXIf'), ...data]);
    assert.deepEqual(pictureInfo(declared(exif(6))), stored('png', true));
    const cut = declared(exif(6).slice(0, ORIENTATION_END - 1));
    assert.deepEqual(pictureInfo(cut), stored('png'));
    assert.equal(needsWholeFile(cut, cut.length + 1000), true);
    // a WebP chunk of size 2^32 - 1 before EXIF jumps past it; the RIFF end is the file's end, so the file is settled
    const jump = webpFile(true, [...text('VP8L'), ...le(0xffffffff, 4), 0, 0], riff('EXIF', exif(6)));
    assert.deepEqual(pictureInfo(jump), stored('webp'));
    assert.equal(needsWholeFile(jump, jump.length + 1000), false);
    // an EXIF chunk whose size runs past the RIFF end is read up to it
    const long = webpFile(true, vp8l(), [...text('EXIF'), ...le(0xffffffff, 4), ...exif(6)]);
    assert.deepEqual(pictureInfo(long), stored('webp', true));
    // an EXIF chunk behind the RIFF end is no part of the WebP, and bytes up to the RIFF end settle it; a RIFF size of
    // 0 ends the WebP before any chunk
    for (const riffSize of [4 + 18 + 12, 0]) {
      const file = webpFile(true, vp8l(), riff('EXIF', exif(6)));
      new DataView(file.buffer).setUint32(4, riffSize, true);
      assert.deepEqual(pictureInfo(file), stored('webp'), `RIFF size ${riffSize}`);
      assert.equal(needsWholeFile(file.subarray(0, WEBP_CHUNKS + 12), file.length), false, `RIFF size ${riffSize}`);
    }
  });
});
