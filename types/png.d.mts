/**
 * @param {import('./resample.mjs').Image} image
 * @param {Fflate} fflate
 * @returns {Generator<number, Uint8Array<ArrayBuffer>>}
 */
export function encodePng(image: import("./resample.mjs").Image, { Zlib, zlibSync, unzlibSync }: Fflate): Generator<number, Uint8Array<ArrayBuffer>>;
/** The deflate level; changing it changes every file's bytes (tests/engine.test.mjs pins one). */
export const LEVEL: 6;
/**
 * takes the compressed bytes
 */
export type OnData = (data: Uint8Array<ArrayBuffer>, final: boolean) => void;
export type Level = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
/**
 * The parts of fflate this writer uses, as fflate's own types declare them: its Zlib stream, and zlibSync and
 * unzlibSync, which deflate and inflate in one step. The finished stream is checked only when both are given.
 */
export type Fflate = {
    Zlib: new (opts: {
        level: Level;
    }, cb?: OnData) => {
        push(data: Uint8Array, final?: boolean): void;
        ondata?: OnData;
    };
    zlibSync?: (data: Uint8Array, opts: {
        level: Level;
    }) => Uint8Array;
    unzlibSync?: (data: Uint8Array) => Uint8Array;
};
