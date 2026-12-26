/**
 * The part `rect` of `plane` at exactly W x H.
 * @param {Plane} plane
 * @param { { sx: number, sy: number, sw: number, sh: number } } rect in source pixels
 * @param {number} W
 * @param {number} H
 * @returns {Generator<number, Image>}
 */
export function resample(plane: Plane, rect: {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
}, W: number, H: number): Generator<number, Image>;
/**
 * The whole of an image at W x H (the preview of the screen's pixels at the size it is shown: an area average, as
 * an eye a little further away sees the grain).
 * @param {Image} image
 * @param {number} W
 * @param {number} H
 * @returns {Generator<number, Image>}
 */
export function scaleTo(image: Image, W: number, H: number): Generator<number, Image>;
/**
 * Drives a generator of this engine to its end and returns its result.
 * @template T
 * @param {Generator<number, T>} gen
 * @returns {T}
 */
export function run<T>(gen: Generator<number, T>): T;
/** @typedef { { data: ArrayLike<number>, width: number, height: number, stride: number, channels: 1 | 3 } } Plane */
/** @typedef { { data: Uint8Array, width: number, height: number, channels: 1 | 3 } } Image */
/** Rows per band: a generator of this engine yields after each band and after the last, shorter one. */
export const BAND: 64;
export function endsBand(y: number, height: number): boolean;
export type Plane = {
    data: ArrayLike<number>;
    width: number;
    height: number;
    stride: number;
    channels: 1 | 3;
};
export type Image = {
    data: Uint8Array;
    width: number;
    height: number;
    channels: 1 | 3;
};
