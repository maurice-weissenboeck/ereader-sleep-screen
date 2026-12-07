// The engine of the sleep screen tool, which the page readmarky.com/tools/sleep-screen and the command share: a
// decoded picture in, the screen's pixels in a tone and the PNG of them out, in exactly the device's pixel size
// (swapped when turned). The worker (browser/worker.mjs) runs these functions on the picture the browser decoded,
// the command (cli/main.mjs) on the one sharp decoded; tests/engine.test.mjs runs the same functions in Node. Decoding
// is not part of this engine: from the decoded pixels on, the same input and the same version of fflate give the
// same bytes.
//
//   const source = prepareSource(rgba, width, height)                 // the picture, and its grey plane
//   const image  = run(renderScreen(source, view, device, tone))      // { data, width, height, channels }
//   const png    = run(encodePng(image, fflate))                      // Uint8Array
//
// Every step is a generator that yields the fraction done after each band of BAND rows and after the last, shorter
// one (resample.mjs), so the worker can report progress and stop between bands.

import { sourceRect, screenOf } from './geometry.mjs';
import { isTone } from './limits.mjs';
import { resample, run, scaleTo } from './resample.mjs';
import { applyTone, greyOf } from './tone.mjs';
import { encodePng } from './png.mjs';

export { LIMITS, TONES, TONE_IDS, REFUSALS, Refused, isTone, tonesFor } from './limits.mjs';
export { HEAD_BYTES, pictureInfo, needsWholeFile, checkPicture, workSize } from './header.mjs';
export { slicer, Stopped } from './slices.mjs';
export { KINDS, START, step, mustStop, keptScreen, screenKey } from './tasks.mjs';
export { ZOOM, newView, screenOf, sourceRect, moveView, zoomView, fileName } from './geometry.mjs';
export { resample, scaleTo, run, BAND } from './resample.mjs';
export { applyTone, greyOf } from './tone.mjs';
export { encodePng, LEVEL } from './png.mjs';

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
export function prepareSource(rgba, width, height) {
  checkSize(width, height);
  if (rgba.length !== width * height * 4) throw new RangeError(`${rgba.length} bytes are not ${width} x ${height} RGBA`);
  return { rgba, grey: greyOf(rgba, width, height), width, height };
}

/**
 * Throws a RangeError unless width x height is a size in whole pixels of at least 1 x 1.
 * @param {number} width
 * @param {number} height
 */
function checkSize(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`${width} x ${height} is not a size in whole pixels of at least 1 x 1`);
  }
}

/**
 * Throws a RangeError unless `view` is a view as the engine reads it: zoom, cx and cy are finite numbers, fit is
 * 'fill' or 'whole', and turned is true or false. sourceRect keeps a finite zoom and centre inside their ranges; NaN
 * passes through its clamping and would give a black screen, and neither the page nor the command makes a view with
 * a number that is not finite, so such a view is refused rather than drawn.
 * @param {import('./geometry.mjs').View} view
 */
function checkView(view) {
  for (const name of /** @type {const} */ (['zoom', 'cx', 'cy'])) {
    if (!Number.isFinite(view[name])) throw new RangeError(`the view's ${name} is not a finite number`);
  }
  if (view.fit !== 'fill' && view.fit !== 'whole') throw new RangeError("the view's fit is neither 'fill' nor 'whole'");
  if (typeof view.turned !== 'boolean') throw new RangeError("the view's turned is neither true nor false");
}

/**
 * A generator's fractions mapped onto [from, to].
 * @template T
 * @param {Generator<number, T>} gen
 * @param {number} from
 * @param {number} to
 * @returns {Generator<number, T>}
 */
function* part(gen, from, to) {
  for (;;) {
    const step = gen.next();
    if (step.done) return step.value;
    yield from + (to - from) * step.value;
  }
}

/**
 * The screen's pixels: the part of the picture the view puts on the screen, at the screen's exact size, in the tone.
 * @param {Source} source
 * @param {import('./geometry.mjs').View} view
 * @param {Device} device
 * @param {import('./limits.mjs').Tone} tone colour only on a colour device
 * @returns {Generator<number, import('./resample.mjs').Image>}
 */
export function* renderScreen(source, view, device, tone) {
  // the tone and the view are checked before the work, so that a wrong one never costs a resample
  if (!isTone(tone)) throw new Error(`unknown tone ${tone}`);
  checkView(view);
  if (tone === 'colour' && !device.colour) throw new Error('the tone Colour on a device without a colour screen');
  const screen = screenOf(device, view);
  const rect = sourceRect(source, screen, view);
  const plane = tone === 'colour'
    ? { data: source.rgba, width: source.width, height: source.height, stride: 4, channels: /** @type {3} */ (3) }
    : { data: source.grey, width: source.width, height: source.height, stride: 1, channels: /** @type {1} */ (1) };
  const image = yield* part(resample(plane, rect, screen[0], screen[1]), 0, 0.7);
  return yield* part(applyTone(image, tone), 0.7, 1);
}

/**
 * The screen's pixels scaled down to W x H as RGBA (for a canvas), by area average: what the whole screen looks like
 * when it is shown smaller than its own pixels.
 * @param {import('./resample.mjs').Image} image
 * @param {number} W
 * @param {number} H
 */
export function* previewOf(image, W, H) {
  const small = yield* scaleTo(image, W, H);
  return rgbaOf(small);
}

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
export function pieceOf(image, W, H, fx = 0.5, fy = 0.5) {
  checkSize(W, H);
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) throw new RangeError(`${fx}, ${fy} is not a point of two finite numbers`);
  const w = Math.min(W, image.width);
  const h = Math.min(H, image.height);
  const x0 = Math.max(0, Math.min(image.width - w, Math.round(fx * image.width - w / 2)));
  const y0 = Math.max(0, Math.min(image.height - h, Math.round(fy * image.height - h / 2)));
  const ch = image.channels;
  const data = new Uint8Array(w * h * ch);
  for (let y = 0; y < h; y++) data.set(image.data.subarray(((y0 + y) * image.width + x0) * ch, ((y0 + y) * image.width + x0 + w) * ch), y * w * ch);
  return rgbaOf({ data, width: w, height: h, channels: ch });
}

/**
 * An image of the screen's pixels as opaque RGBA, for a canvas.
 * @param {import('./resample.mjs').Image} image
 */
export function rgbaOf(image) {
  const { data, width, height, channels } = image;
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const from = i * channels;
    const to = i * 4;
    out[to] = data[from];
    out[to + 1] = channels === 3 ? data[from + 1] : data[from];
    out[to + 2] = channels === 3 ? data[from + 2] : data[from];
    out[to + 3] = 255;
  }
  return { data: out, width, height };
}

/**
 * The PNG of the screen's pixels.
 * @param {Source} source
 * @param {import('./geometry.mjs').View} view
 * @param {Device} device
 * @param {import('./limits.mjs').Tone} tone
 * @param {import('./png.mjs').Fflate} fflate
 * @returns {Generator<number, Uint8Array<ArrayBuffer>>}
 */
export function* makePng(source, view, device, tone, fflate) {
  const image = yield* part(renderScreen(source, view, device, tone), 0, 0.8);
  return yield* part(encodePng(image, fflate), 0.8, 1);
}

/**
 * The PNG of the screen's pixels, at once: makePng driven to its end without pauses, for a caller that needs neither
 * progress nor a stop, as the command (cli/main.mjs) and the tests. It needs no Node API and runs wherever fflate does.
 * @param {Source} source
 * @param {import('./geometry.mjs').View} view
 * @param {Device} device
 * @param {import('./limits.mjs').Tone} tone
 * @param {import('./png.mjs').Fflate} fflate
 * @returns {Uint8Array<ArrayBuffer>}
 */
export const pngOf = (source, view, device, tone, fflate) => run(makePng(source, view, device, tone, fflate));
