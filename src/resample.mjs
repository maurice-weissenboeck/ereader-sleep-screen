// Resampling: a part of the picture to exactly W x H pixels, in this code rather than by a canvas, so the result is
// the same in every browser and in Node (tests/engine.test.mjs). Separable: each output pixel is the area average of
// the source pixels it covers where the picture is scaled down, and bilinear where it is scaled up. Where the part
// reaches past the picture (fit 'whole') the screen is white, the lightest tone an e-ink screen has.
//
// The functions are generators that yield the fraction of rows done after each band of BAND rows and after the last
// band, which is shorter when the height is not a multiple of BAND, so their last yield is 1; the tones (tone.mjs) and
// the PNG writer (png.mjs) yield the same way. A caller can report progress and stop between bands; run() drives one
// to its end for code that does not need that.

/** @typedef { { data: ArrayLike<number>, width: number, height: number, stride: number, channels: 1 | 3 } } Plane */
/** @typedef { { data: Uint8Array, width: number, height: number, channels: 1 | 3 } } Image */

/** Rows per band: a generator of this engine yields after each band and after the last, shorter one. */
export const BAND = 64;

/**
 * Whether the row `y` of `height` rows ends a band: the BAND-th row of a band, or the last row.
 * @param {number} y
 * @param {number} height
 */
export const endsBand = (y, height) => (y + 1) % BAND === 0 || y + 1 === height;

/**
 * Taps along one axis: for output index o, `count[o]` source indices from `first[o]` in `index`/`weight`, and the
 * share of white (outside the picture) in `white[o]`.
 * @param {number} start where the part starts, in source pixels
 * @param {number} length the part's length, in source pixels
 * @param {number} outN how many output pixels
 * @param {number} n how many source pixels the picture has along the axis
 */
function taps(start, length, outN, n) {
  const scale = length / outN;
  const first = new Int32Array(outN);
  const count = new Int32Array(outN);
  const white = new Float64Array(outN);
  /** @type {number[]} */
  const index = [];
  /** @type {number[]} */
  const weight = [];
  for (let o = 0; o < outN; o++) {
    first[o] = index.length;
    if (scale >= 1) {
      // area average: the share of [a, b) that each source pixel covers
      const a = start + o * scale;
      const b = a + scale;
      for (let i = Math.floor(a); i < Math.ceil(b); i++) {
        const cover = Math.min(b, i + 1) - Math.max(a, i);
        if (cover <= 0) continue;
        const w = cover / scale;
        if (i < 0 || i >= n) white[o] += w;
        else {
          index.push(i);
          weight.push(w);
        }
      }
    } else {
      // bilinear between the two source pixels around the output pixel's centre; white outside the picture
      const c = start + (o + 0.5) * scale;
      if (c < 0 || c >= n) white[o] = 1;
      else {
        const p = c - 0.5;
        const i0 = Math.floor(p);
        const t = p - i0;
        const a = Math.min(n - 1, Math.max(0, i0));
        const b = Math.min(n - 1, Math.max(0, i0 + 1));
        if (a === b) {
          index.push(a);
          weight.push(1);
        } else {
          index.push(a, b);
          weight.push(1 - t, t);
        }
      }
    }
    count[o] = index.length - first[o];
  }
  return { first, count, white, index: Int32Array.from(index), weight: Float64Array.from(weight) };
}

/**
 * The part `rect` of `plane` at exactly W x H.
 * @param {Plane} plane
 * @param { { sx: number, sy: number, sw: number, sh: number } } rect in source pixels
 * @param {number} W
 * @param {number} H
 * @returns {Generator<number, Image>}
 */
export function* resample(plane, rect, W, H) {
  if (!(Number.isInteger(W) && Number.isInteger(H) && W > 0 && H > 0)) throw new RangeError(`not a size: ${W} x ${H}`);
  const { data, width: n, stride } = plane;
  const ch = plane.channels;
  const hx = taps(rect.sx, rect.sw, W, n);
  const vy = taps(rect.sy, rect.sh, H, plane.height);
  const out = new Uint8Array(W * H * ch);
  /** @type {Map<number, Float64Array>} */
  const rows = new Map();
  const rowOf = (/** @type {number} */ j) => {
    let r = rows.get(j);
    if (r) return r;
    r = new Float64Array(W * ch);
    const base = j * n;
    for (let x = 0; x < W; x++) {
      const f = hx.first[x];
      const k1 = f + hx.count[x];
      for (let c = 0; c < ch; c++) {
        let v = hx.white[x] * 255;
        for (let k = f; k < k1; k++) v += hx.weight[k] * data[(base + hx.index[k]) * stride + c];
        r[x * ch + c] = v;
      }
    }
    rows.set(j, r);
    return r;
  };
  for (let y = 0; y < H; y++) {
    const f = vy.first[y];
    const k1 = f + vy.count[y];
    // rows above the first one this output row needs are not needed again (the taps only move down)
    if (k1 > f) for (const j of rows.keys()) if (j < vy.index[f]) rows.delete(j);
    const line = y * W * ch;
    const white = vy.white[y] * 255;
    for (let i = 0; i < W * ch; i++) {
      let v = white;
      for (let k = f; k < k1; k++) v += vy.weight[k] * rowOf(vy.index[k])[i];
      out[line + i] = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
    }
    if (endsBand(y, H)) yield (y + 1) / H;
  }
  return { data: out, width: W, height: H, channels: ch };
}

/**
 * The whole of an image at W x H (the preview of the screen's pixels at the size it is shown: an area average, as
 * an eye a little further away sees the grain).
 * @param {Image} image
 * @param {number} W
 * @param {number} H
 * @returns {Generator<number, Image>}
 */
export function* scaleTo(image, W, H) {
  return yield* resample({ data: image.data, width: image.width, height: image.height, stride: image.channels, channels: image.channels }, { sx: 0, sy: 0, sw: image.width, sh: image.height }, W, H);
}

/**
 * Drives a generator of this engine to its end and returns its result.
 * @template T
 * @param {Generator<number, T>} gen
 * @returns {T}
 */
export function run(gen) {
  for (;;) {
    const step = gen.next();
    if (step.done) return step.value;
  }
}
