/**
 * @param { { sliceMs?: number, now?: () => number } } [options]
 * @returns { { drive: <T>(gen: Generator<number, T>, hooks?: { progress?: (f: number) => void, stopped?: () => boolean }) => Promise<T>,
 *   pause: () => Promise<void>, close: () => void } }
 */
export function slicer({ sliceMs, now }?: {
    sliceMs?: number;
    now?: () => number;
}): {
    drive: <T>(gen: Generator<number, T>, hooks?: {
        progress?: (f: number) => void;
        stopped?: () => boolean;
    }) => Promise<T>;
    pause: () => Promise<void>;
    close: () => void;
};
export class Stopped extends Error {
}
