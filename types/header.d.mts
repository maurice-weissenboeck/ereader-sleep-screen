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
export function pictureInfo(b: Uint8Array): PictureInfo | null;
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
export function needsWholeFile(head: Uint8Array, size: number): boolean;
/**
 * The refusal for a file, or its size as shown. `bytes` are its first bytes (HEAD_BYTES, or all of them where
 * needsWholeFile says so), `size` its length.
 * @param { { size: number, bytes: Uint8Array } } file
 * @returns {PictureInfo}
 */
export function checkPicture({ size, bytes }: {
    size: number;
    bytes: Uint8Array;
}): PictureInfo;
/**
 * The size of the working copy: the picture's own, or scaled down to at most LIMITS.workPixels, keeping its shape.
 * @param { { width: number, height: number } } size the picture's size as shown
 */
export function workSize({ width, height }: {
    width: number;
    height: number;
}): {
    width: number;
    height: number;
};
/** The bytes from a file's start that are read first; needsWholeFile says when a file is read whole. */
export const HEAD_BYTES: number;
export type PictureType = "jpeg" | "png" | "webp" | "gif" | "avif";
/**
 * a picture's type
 *   and its size as shown. turnInDoubt, set only on a WebP or a PNG and absent otherwise: the file's Exif data asks
 *   for a quarter turn that decoders may or may not apply, so a decoder may give the size with width and height
 *   swapped.
 */
export type PictureInfo = {
    type: PictureType;
    width: number;
    height: number;
    turnInDoubt?: true;
};
/**
 * what some first bytes of a file say. info: as
 *   pictureInfo returns it. settled: no more bytes of the same file can change info. It is false for a JPEG or an
 *   AVIF whose size is not in the bytes yet, and for a PNG or a WebP whose Exif data may still follow.
 */
export type Reading = {
    info: PictureInfo | null;
    settled: boolean;
};
/**
 * what the Exif data of a PNG or a WebP says, as far as the bytes
 *   go. turn: an Exif block in them asks for a quarter turn. none: the file holds no such block. unsettled: the
 *   bytes end before the walk can tell, and the rest of the file may hold one.
 */
export type ExifTurn = "turn" | "none" | "unsettled";
/**
 * a whole box in the bytes: its type, where its content
 *   starts (after the size and the type) and where the box ends
 */
export type Box = {
    type: string;
    body: number;
    end: number;
};
/**
 * reads a number from the bytes `b` at index `i`
 */
export type ReadAt = (b: Uint8Array, i: number) => number;
/**
 * reads `n` bytes from index `i` as text
 */
export type ReadText = (b: Uint8Array, i: number, n: number) => string;
