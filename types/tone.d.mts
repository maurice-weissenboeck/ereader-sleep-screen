/**
 * The grey plane of an RGBA picture (one byte per pixel), from which the grey tones are cut.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 */
export function greyOf(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Uint8Array<ArrayBuffer>;
/**
 * Applies a tone in place to an image of the screen's pixels (one channel for the grey tones, three for colour).
 * @param {import('./resample.mjs').Image} image
 * @param {import('./limits.mjs').Tone} tone
 * @returns {Generator<number, import('./resample.mjs').Image>}
 */
export function applyTone(image: import("./resample.mjs").Image, tone: import("./limits.mjs").Tone): Generator<number, import("./resample.mjs").Image>;
