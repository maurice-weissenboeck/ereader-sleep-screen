// Decoding a picture for the command ereader-sleep-screen: the one file that knows the decoder (sharp, on libvips).
// It refuses what the page refuses, with the page's sentences (checkPicture, REFUSALS), and gives the engine what the
// page's worker gives it: the picture as it is shown (its Exif orientation applied), opaque on white (the screen's
// paper), scaled down to the engine's working size (workSize) when it has more pixels than that.
//
// The decode is exact where nothing needs computing: an opaque sRGB PNG below the working size gives its own pixels.
// Scaling down, laying transparency on white and turning a colour profile into sRGB are libvips' arithmetic, the same
// for the same bytes and the same versions of sharp and libvips.
//
// The picture's shape comes from sharp alone, never from the header the page reads: checkPicture only refuses (by
// bytes, type and longest side, which a turn does not change), and workSize gets the size sharp reports with its
// orientation applied. Where the header marks a WebP or a PNG turnInDoubt, the command and a browser can give the
// picture in different shapes, turned in one and as stored in the other. sharp turns a PNG by an eXIf chunk before its
// picture data (IDAT) and a WebP by an EXIF chunk that its VP8X flags announce; it keeps the stored shape for an eXIf
// after the picture data and for an EXIF chunk that is not announced (tests/header.test.mjs). A browser may do either.
// A JPEG's Exif orientation and an AVIF's irot turn the picture in both.

import sharp from 'sharp';

import { LIMITS, REFUSALS, Refused, checkPicture, workSize } from '../src/index.mjs';

/**
 * The refusal of a file that looks like a picture but that the decoder cannot read. The page's own sentence for this
 * case (REFUSALS['not-readable']) names the browser.
 */
export const NOT_READABLE = 'This file looks like a picture, but it cannot be read.';

/**
 * How the decoder reads a file: turned as its Exif orientation says, and refused when libvips reports an error in it,
 * not for a warning. That refuses a JPEG cut before its end, but reads a PNG that lacks only its last chunk (IEND).
 * limitInputPixels bounds width times height, not the longest side: libvips refuses a picture of more pixels than the
 * longest side the page takes, squared, already when it reads the size, so that no such picture is decoded whatever
 * its header claims. decode refuses a longer side itself.
 */
const READING = Object.freeze({ autoOrient: true, failOn: 'error', limitInputPixels: LIMITS.maxSide * LIMITS.maxSide });

/**
 * @typedef { { kind: 'picture', rgba: Uint8Array, width: number, height: number } } Picture RGBA, opaque, as shown
 * @typedef { { kind: 'refused', code: 'not-a-picture' | 'too-large' | 'too-long' | 'not-readable', message: string } } Refusal
 */

/** @type {Refusal} */
const UNREADABLE = Object.freeze({ kind: 'refused', code: 'not-readable', message: NOT_READABLE });

/**
 * The picture a file holds, ready for prepareSource, or why it is refused.
 * @param {Uint8Array} bytes the whole file
 * @returns {Promise<Picture | Refusal>}
 */
export async function decode(bytes) {
  try {
    checkPicture({ size: bytes.length, bytes });
  } catch (error) {
    if (error instanceof Refused) return { kind: 'refused', code: error.code, message: error.message };
    throw error;
  }
  const image = sharp(bytes, READING);
  const metadata = await fromFile(image.metadata());
  if (metadata.kind === 'unreadable') return UNREADABLE;
  // the size after the Exif orientation, as the page's worker sizes the working copy from the decoded picture
  const shown = metadata.value.autoOrient;
  // the header the page reads can state a smaller size than the decoder finds (a GIF whose first frame is larger than
  // its screen)
  if (Math.max(shown.width, shown.height) > LIMITS.maxSide) return { kind: 'refused', code: 'too-long', message: REFUSALS['too-long'] };
  const size = workSize(shown);
  const fits = size.width === shown.width && size.height === shown.height;
  const sized = fits ? image : image.resize({ width: size.width, height: size.height, fit: 'fill', fastShrinkOnLoad: false });
  const pixels = sized.flatten({ background: '#ffffff' }).toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' });
  const decoded = await fromFile(pixels.toBuffer({ resolveWithObject: true }));
  if (decoded.kind === 'unreadable') return UNREADABLE;
  const { data, info } = decoded.value;
  if (info.channels !== 4 || data.length !== info.width * info.height * 4) {
    throw new Error(`the decoder gave ${data.length} bytes in ${info.channels} channels for ${info.width} x ${info.height} pixels, not RGBA`);
  }
  return { kind: 'picture', rgba: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

/**
 * What libvips read from the file, or that it could not read it. Only the promise of a call that reads the file is
 * awaited here: sharp throws for a wrong option of ours when the call is made, before there is a promise, and that
 * error is thrown on.
 * @template T
 * @param {Promise<T>} reading
 * @returns {Promise<{ kind: 'read', value: T } | { kind: 'unreadable' }>}
 */
async function fromFile(reading) {
  try {
    return { kind: 'read', value: await reading };
  } catch {
    // sharp rejects a file it cannot read with a message of several lines that changes between its versions
    return { kind: 'unreadable' };
  }
}
