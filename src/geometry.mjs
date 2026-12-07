// Where the picture lands on the screen: the view (zoom, centre, fit, turned), the screen's pixels in the direction
// it is held, and the part of the picture that fills it. Shared by the page readmarky.com/tools/sleep-screen, where
// the picture is moved into place, by its worker, which makes the screen's pixels, and by the command, so all of them
// crop the same part. Pure functions of numbers; no DOM.

export const ZOOM = Object.freeze({ min: 1, max: 6 });

/** @typedef { { zoom: number, cx: number, cy: number, fit: 'fill' | 'whole', turned: boolean } } View */

/** @returns {View} the picture centred, filling the screen, the device upright */
export const newView = () => ({ zoom: 1, cx: 0.5, cy: 0.5, fit: 'fill', turned: false });

/**
 * The screen's pixels in the direction it is held: [width, height], upright as the device data has them, or turned
 * to landscape (swapped).
 * @param { { pixels: number[] } } device
 * @param { { turned: boolean } } view
 */
export const screenOf = (device, view) => (view.turned ? [device.pixels[1], device.pixels[0]] : [device.pixels[0], device.pixels[1]]);

/** The number `v`, kept between `lo` and `hi`. @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * The part of the picture that lands on the screen, in picture pixels (fractions allowed). 'fill' covers the screen
 * and cuts the rest; 'whole' shows the whole picture at zoom 1 and leaves the rest of the screen white (the rectangle
 * then reaches past the picture). Zoom shrinks the part around the centre (cx, cy, fractions of the picture), which
 * is kept so far inside that the part never leaves the picture where the picture is larger than it.
 * @param { { width: number, height: number } } pic
 * @param {number[]} screen [width, height] from screenOf
 * @param {View} view
 */
export function sourceRect(pic, screen, view) {
  const [w, h] = screen;
  const base = view.fit === 'whole' ? Math.max(pic.width / w, pic.height / h) : Math.min(pic.width / w, pic.height / h);
  const scale = base / clamp(view.zoom, ZOOM.min, ZOOM.max);
  const sw = w * scale;
  const sh = h * scale;
  const cx = clamp(view.cx * pic.width, Math.min(sw, pic.width) / 2, pic.width - Math.min(sw, pic.width) / 2);
  const cy = clamp(view.cy * pic.height, Math.min(sh, pic.height) / 2, pic.height - Math.min(sh, pic.height) / 2);
  return { sx: cx - sw / 2, sy: cy - sh / 2, sw, sh };
}

/**
 * The view after moving the picture under the screen by (dx, dy) in units of the screen as shown (a drag of a whole
 * screen's width is dx = 1). The centre stays where sourceRect can use it, so a move past the edge does not pile up.
 * A move by NaN is no move: the page divides a drag by the width and height the screen is shown at, which is 0 / 0
 * for a pointer that has not moved over a screen shown at no size, and clamping would keep NaN in the view.
 * @param {View} view not changed
 * @param { { width: number, height: number } } pic
 * @param {number[]} screen [width, height] from screenOf
 * @param {number} dx
 * @param {number} dy
 * @returns {View}
 */
export function moveView(view, pic, screen, dx, dy) {
  const { sw, sh } = sourceRect(pic, screen, view);
  const halfW = Math.min(sw, pic.width) / 2 / pic.width;
  const halfH = Math.min(sh, pic.height) / 2 / pic.height;
  return {
    ...view,
    cx: clamp(view.cx - ((Number.isNaN(dx) ? 0 : dx) * sw) / pic.width, halfW, 1 - halfW),
    cy: clamp(view.cy - ((Number.isNaN(dy) ? 0 : dy) * sh) / pic.height, halfH, 1 - halfH),
  };
}

/**
 * The view zoomed by `factor` (above 1 zooms in), kept between ZOOM.min and ZOOM.max. A factor of NaN keeps the zoom,
 * as clamping would keep NaN in the view.
 * @param {View} view not changed
 * @param {number} factor
 * @returns {View}
 */
export const zoomView = (view, factor) => ({ ...view, zoom: clamp(view.zoom * (Number.isNaN(factor) ? 1 : factor), ZOOM.min, ZOOM.max) });

/**
 * The file's name: the pixel size names the screen it is made for.
 * @param {number[]} screen [width, height]
 */
export const fileName = (screen) => `marky-sleep-${screen[0]}x${screen[1]}.png`;
