// What the page readmarky.com/tools/sleep-screen and the command take, and the tones they offer. The page states these
// limits from here (the site's build writes them into the page's text), and tests/engine.test.mjs holds the engine to
// them. No DOM, no browser API.

export const LIMITS = Object.freeze({
  /** a larger file is refused before it is read */
  maxBytes: 40 * 1024 * 1024,
  /** a picture longer than this on one side is refused (its header says so before it is decoded) */
  maxSide: 12_000,
  /**
   * The working copy of a picture has at most this many pixels: a larger one is scaled down while it is decoded
   * (16 million pixels are 64 MB of RGBA; iOS refuses a canvas above 16,777,216 pixels). The largest screen in the
   * device data has 7,680,000 pixels, so the working copy is never smaller than the screen it is cut for.
   */
  workPixels: 16_000_000,
  /**
   * The file types the page's file chooser offers (the site's build writes them into its accept attribute); GIF and
   * AVIF are read too when the browser can. Only the page reads this list: the worker and the command check a picture
   * by its first bytes (checkPicture in header.mjs), not by a list of types.
   */
  types: Object.freeze(['jpeg', 'png', 'webp']),
});

/** The tones, in the page's order. Colour is offered only for a device whose maker states a colour screen. */
export const TONES = Object.freeze([
  Object.freeze({ id: 'dither', name: 'Dithered', words: '16 greys with a fine grain, so skies and skin keep their soft steps.' }),
  Object.freeze({ id: 'grey16', name: 'Plain', words: '16 greys without grain; a sky can show bands.' }),
  Object.freeze({ id: 'bw', name: 'Black and white', words: 'Two tones, like a print.' }),
  Object.freeze({ id: 'colour', name: 'Colour', words: '4,096 colours, with a fine grain, for a colour screen.' }),
]);
export const TONE_IDS = Object.freeze(TONES.map((t) => t.id));

/** @typedef {(typeof TONE_IDS)[number]} Tone a tone's id */

/** Whether a text is a tone's id. @param {string} text @returns {text is Tone} */
export const isTone = (text) => TONE_IDS.some((id) => id === text);

/**
 * The tones a device offers: Colour first on a colour screen (its own tone), left out elsewhere.
 * @param { { colour: boolean } } device
 */
export function tonesFor(device) {
  return device.colour ? [TONES[3], TONES[0], TONES[1], TONES[2]] : [TONES[0], TONES[1], TONES[2]];
}

/** Why a file is refused: one sentence for each reason. */
export const REFUSALS = Object.freeze({
  'not-a-picture': 'This file is not a picture.',
  'too-large': `This picture is larger than ${LIMITS.maxBytes / (1024 * 1024)} MB.`,
  'too-long': `This picture is longer than ${LIMITS.maxSide.toLocaleString('en-US')} pixels on one side.`,
  'not-readable': 'This browser cannot read the picture.',
});

export class Refused extends Error {
  /** @param {keyof typeof REFUSALS} code */
  constructor(code) {
    super(REFUSALS[code]);
    this.code = code;
  }
}
