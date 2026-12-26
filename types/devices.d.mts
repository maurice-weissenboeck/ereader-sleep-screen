/**
 * @param {any} data the parsed devices.json
 * @returns {string[]} what is wrong, empty when nothing is
 */
export function deviceProblems(data: any): string[];
/**
 * The makers with at least one model, in the data's order, as the page names them: "A, B and C".
 * @param { { makers: import('./find.mjs').Maker[], models: import('./find.mjs').Model[] } } data the device data,
 *   checked by deviceProblems
 * @returns {string}
 */
export function makersLine(data: {
    makers: import("./find.mjs").Maker[];
    models: import("./find.mjs").Model[];
}): string;
/** The pixels one side of a screen may have. */
export const SIDE: Readonly<{
    min: 200;
    max: 4000;
}>;
/** Where a ppi comes from: the maker states it, it follows from the maker's pixels and diagonal, or third parties state it. */
export const PPI_ORIGINS: readonly string[];
/** How a third-party source knows the size, where it is more than a list: an owner read it on the running device. */
export const READ_FROM_DEVICE: "read from the device";
