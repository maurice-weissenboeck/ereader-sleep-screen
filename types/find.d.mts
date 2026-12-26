/**
 * The words of a text, as both sides of the match see them.
 * @param {string} text
 * @returns {string[]}
 */
export function words(text: string): string[];
/**
 * The words of a query that count: its words without those that name no model, a maker's other name as the maker.
 * @param {string} query
 * @returns {string[]}
 */
export function queryWords(query: string): string[];
/**
 * @typedef { { id: string, name: string } } Maker
 * @typedef { { id: string, maker: string, name: string, pixels: number[] } } Model
 * @typedef { { id: string, maker: string, model: string, width: number, height: number } } Row
 *   width and height: the screen in pixels with the e-reader held upright, as the data holds them
 */
/**
 * Every model of `data` that matches every word of `query`, in the data's order.
 * @template {Model} M
 * @param {string} query maker and model words, free text
 * @param { { makers: Maker[], models: M[] } } data the device data (devices.json)
 * @returns { { words: string[], models: M[] } } words: the words that counted
 */
export function matchingModels<M extends Model>(query: string, data: {
    makers: Maker[];
    models: M[];
}): {
    words: string[];
    models: M[];
};
/**
 * Of `models`, those the query names in full: every word of the model's name is a word of the query. The words
 * "reMarkable Paper Pro" match the Paper Pro and the Paper Pro Move and name only the first in full.
 * @template {Model} M
 * @param {string} query
 * @param {M[]} models
 * @returns {M[]}
 */
export function namedInFull<M extends Model>(query: string, models: M[]): M[];
/**
 * The models of `data` that match every word of `query`, at most MAX_MATCHES, in the data's order.
 * @param {string} query maker and model words, free text
 * @param { { makers: Maker[], models: Model[] } } data the device data (devices.json)
 * @returns { { words: string[], rows: Row[], total: number } } words: the words that counted; total: every match
 */
export function findModels(query: string, data: {
    makers: Maker[];
    models: Model[];
}): {
    words: string[];
    rows: Row[];
    total: number;
};
/** The most models one answer lists; the total says how many matched. */
export const MAX_MATCHES: 8;
/**
 * The longest query the page's tool find_ereader_screen_size takes, in characters: the page gives it as the
 * maxLength of the tool's input and refuses a longer query before it searches. Only the page reads it; findModels
 * itself takes a query of any length.
 */
export const MAX_QUERY: 200;
export type Maker = {
    id: string;
    name: string;
};
export type Model = {
    id: string;
    maker: string;
    name: string;
    pixels: number[];
};
/**
 * width and height: the screen in pixels with the e-reader held upright, as the data holds them
 */
export type Row = {
    id: string;
    maker: string;
    model: string;
    width: number;
    height: number;
};
