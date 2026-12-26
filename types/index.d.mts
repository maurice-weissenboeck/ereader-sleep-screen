/**
 * @typedef { { rgba: Uint8Array | Uint8ClampedArray, grey: Uint8Array, width: number, height: number } } Source
 * @typedef { { pixels: number[], colour: boolean } } Device
 */
/**
 * A decoded picture (RGBA, opaque) with its grey plane, ready to be cut for any screen. The grey plane is made for
 * every picture, so that one source serves all four tones. The pixels are kept, not copied: they must not change
 * while the source is in use.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @returns {Source}
 */
export function prepareSource(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Source;
/**
 * The screen's pixels: the part of the picture the view puts on the screen, at the screen's exact size, in the tone.
 * @param {Source} source
 * @param {import('./geometry.mjs').View} view
 * @param {Device} device
 * @param {import('./limits.mjs').Tone} tone colour only on a colour device
 * @returns {Generator<number, import('./resample.mjs').Image>}
 */
export function renderScreen(source: Source, view: import("./geometry.mjs").View, device: Device, tone: import("./limits.mjs").Tone): Generator<number, import("./resample.mjs").Image>;
/**
 * The screen's pixels scaled down to W x H as RGBA (for a canvas), by area average: what the whole screen looks like
 * when it is shown smaller than its own pixels.
 * @param {import('./resample.mjs').Image} image
 * @param {number} W
 * @param {number} H
 */
export function previewOf(image: import("./resample.mjs").Image, W: number, H: number): Generator<number, {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
}, any>;
/**
 * A piece of the screen's pixels at 100 %, one pixel of the screen to one pixel of the piece, as RGBA: W x H pixels
 * around the point (fx, fy) (fractions of the screen), kept inside the screen; a piece larger than the screen is the
 * whole screen. W x H is a size in whole pixels of at least 1 x 1 and fx, fy are finite numbers, or it throws a
 * RangeError.
 * @param {import('./resample.mjs').Image} image
 * @param {number} W
 * @param {number} H
 * @param {number} [fx]
 * @param {number} [fy]
 */
export function pieceOf(image: import("./resample.mjs").Image, W: number, H: number, fx?: number, fy?: number): {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
};
/**
 * An image of the screen's pixels as opaque RGBA, for a canvas.
 * @param {import('./resample.mjs').Image} image
 */
export function rgbaOf(image: import("./resample.mjs").Image): {
    data: Uint8ClampedArray<ArrayBuffer>;
    width: number;
    height: number;
};
/**
 * The PNG of the screen's pixels.
 * @param {Source} source
 * @param {import('./geometry.mjs').View} view
 * @param {Device} device
 * @param {import('./limits.mjs').Tone} tone
 * @param {import('./png.mjs').Fflate} fflate
 * @returns {Generator<number, Uint8Array<ArrayBuffer>>}
 */
export function makePng(source: Source, view: import("./geometry.mjs").View, device: Device, tone: import("./limits.mjs").Tone, fflate: import("./png.mjs").Fflate): Generator<number, Uint8Array<ArrayBuffer>>;
export function pngOf(source: Source, view: import("./geometry.mjs").View, device: Device, tone: import("./limits.mjs").Tone, fflate: import("./png.mjs").Fflate): Uint8Array<ArrayBuffer>;
export type Source = {
    rgba: Uint8Array | Uint8ClampedArray;
    grey: Uint8Array;
    width: number;
    height: number;
};
export type Device = {
    pixels: number[];
    colour: boolean;
};
export { LIMITS, TONES, TONE_IDS, REFUSALS, Refused, isTone, tonesFor } from "./limits.mjs";
export { HEAD_BYTES, pictureInfo, needsWholeFile, checkPicture, workSize } from "./header.mjs";
export { slicer, Stopped } from "./slices.mjs";
export { KINDS, START, step, mustStop, keptScreen, screenKey } from "./tasks.mjs";
export { ZOOM, newView, screenOf, sourceRect, moveView, zoomView, fileName } from "./geometry.mjs";
export { resample, scaleTo, run, BAND } from "./resample.mjs";
export { applyTone, greyOf } from "./tone.mjs";
export { encodePng, LEVEL } from "./png.mjs";
