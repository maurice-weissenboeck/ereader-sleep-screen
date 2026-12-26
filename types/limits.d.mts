/**
 * The tones a device offers: Colour first on a colour screen (its own tone), left out elsewhere.
 * @param { { colour: boolean } } device
 */
export function tonesFor(device: {
    colour: boolean;
}): (Readonly<{
    id: "dither";
    name: "Dithered";
    words: "16 greys with a fine grain, so skies and skin keep their soft steps.";
}> | Readonly<{
    id: "grey16";
    name: "Plain";
    words: "16 greys without grain; a sky can show bands.";
}> | Readonly<{
    id: "bw";
    name: "Black and white";
    words: "Two tones, like a print.";
}> | Readonly<{
    id: "colour";
    name: "Colour";
    words: "4,096 colours, with a fine grain, for a colour screen.";
}>)[];
export const LIMITS: Readonly<{
    /** a larger file is refused before it is read */
    maxBytes: number;
    /** a picture longer than this on one side is refused (its header says so before it is decoded) */
    maxSide: 12000;
    /**
     * The working copy of a picture has at most this many pixels: a larger one is scaled down while it is decoded
     * (16 million pixels are 64 MB of RGBA; iOS refuses a canvas above 16,777,216 pixels). The largest screen in the
     * device data has 7,680,000 pixels, so the working copy is never smaller than the screen it is cut for.
     */
    workPixels: 16000000;
    /**
     * The file types the page's file chooser offers (the site's build writes them into its accept attribute); GIF and
     * AVIF are read too when the browser can. Only the page reads this list: the worker and the command check a picture
     * by its first bytes (checkPicture in header.mjs), not by a list of types.
     */
    types: readonly string[];
}>;
/** The tones, in the page's order. Colour is offered only for a device whose maker states a colour screen. */
export const TONES: readonly (Readonly<{
    id: "dither";
    name: "Dithered";
    words: "16 greys with a fine grain, so skies and skin keep their soft steps.";
}> | Readonly<{
    id: "grey16";
    name: "Plain";
    words: "16 greys without grain; a sky can show bands.";
}> | Readonly<{
    id: "bw";
    name: "Black and white";
    words: "Two tones, like a print.";
}> | Readonly<{
    id: "colour";
    name: "Colour";
    words: "4,096 colours, with a fine grain, for a colour screen.";
}>)[];
export const TONE_IDS: readonly ("dither" | "grey16" | "bw" | "colour")[];
export function isTone(text: string): text is Tone;
/** Why a file is refused: one sentence for each reason. */
export const REFUSALS: Readonly<{
    'not-a-picture': "This file is not a picture.";
    'too-large': `This picture is larger than ${number} MB.`;
    'too-long': `This picture is longer than ${string} pixels on one side.`;
    'not-readable': "This browser cannot read the picture.";
}>;
export class Refused extends Error {
    /** @param {keyof typeof REFUSALS} code */
    constructor(code: keyof typeof REFUSALS);
    code: "not-a-picture" | "too-large" | "too-long" | "not-readable";
}
/**
 * a tone's id
 */
export type Tone = (typeof TONE_IDS)[number];
