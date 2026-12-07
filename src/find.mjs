// Finding e-readers of the device data by words. The page readmarky.com/tools/sleep-screen offers an AI agent that
// works in the browser a tool named find_ereader_screen_size, through WebMCP (a browser API, on trial in Chrome, with
// which a page offers its own tools to such an agent); this file is that tool's matching. Pure: the device data in,
// the models whose words hold every word of the query out, in the data's order. No request, no state, no file.
//
// A word of the query matches a word of the model (its maker's name and its own name) when the two are equal or,
// for a word of three letters or more, when the model's word starts with it ("paper" finds Paperwhite and Paper Pro).
// A number matches the same number or the whole part of a decimal ("10" finds 10.3). Case, accents and punctuation
// do not count, "colour" is "color", a Roman II or III is 2 or 3, letters and digits are parted ("Air6" is "air 6"),
// and a few words that name no model ("the", "e-reader", "model") are left out of the query. A maker's other name
// (Amazon for Kindle, Onyx for BOOX, Rakuten for Kobo, Ratta for Supernote) counts as the maker.

/** The most models one answer lists; the total says how many matched. */
export const MAX_MATCHES = 8;

/**
 * The longest query the page's tool find_ereader_screen_size takes, in characters: the page gives it as the
 * maxLength of the tool's input and refuses a longer query before it searches. Only the page reads it; findModels
 * itself takes a query of any length.
 */
export const MAX_QUERY = 200;

/** Words a query may carry that name no model. */
const STOP = new Set([
  'a', 'an', 'the', 'my', 'our', 'your', 'for', 'of', 'with', 'and', 'or', 'by', 'from', 'to', 'in', 'on',
  'e', 'reader', 'readers', 'ereader', 'ereaders', 'ebook', 'ebooks', 'book', 'books', 'ink', 'eink',
  'model', 'models', 'device', 'devices', 'tablet', 'tablets', 'screen', 'screens', 'display',
  'size', 'sizes', 'pixel', 'pixels', 'resolution', 'sleep', 'wallpaper', 'lock', 'cover',
]);

/** Other names of a maker, as the maker's own word. */
const ALIASES = new Map([
  ['amazon', 'kindle'],
  ['onyx', 'boox'],
  ['rakuten', 'kobo'],
  ['ratta', 'supernote'],
]);

const ROMAN = new Map([['ii', '2'], ['iii', '3']]);

/**
 * The words of a text, as both sides of the match see them.
 * @param {string} text
 * @returns {string[]}
 */
export function words(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\p{L})(\d)/gu, '$1 $2')
    .replace(/(\d)(\p{L})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}.]+/u)
    .flatMap((w) => w.split(/(?<!\d)\.|\.(?!\d)/))
    .filter(Boolean)
    .map((w) => ROMAN.get(w) ?? w.replace(/^colour/, 'color'));
}

/**
 * The words of a query that count: its words without those that name no model, a maker's other name as the maker.
 * @param {string} query
 * @returns {string[]}
 */
export function queryWords(query) {
  return [...new Set(words(query).filter((w) => !STOP.has(w)).map((w) => ALIASES.get(w) ?? w))];
}

const isNumber = (/** @type {string} */ w) => /^\d+(?:\.\d+)?$/.test(w);

/** Whether the query's word `q` matches the model's word `m`. @param {string} q @param {string} m */
function matches(q, m) {
  if (q === m) return true;
  if (isNumber(q)) return isNumber(m) && !q.includes('.') && m.startsWith(`${q}.`);
  return q.length >= 3 && m.startsWith(q);
}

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
export function matchingModels(query, data) {
  const asked = queryWords(query);
  if (asked.length === 0) return { words: asked, models: [] };
  const makers = new Map(data.makers.map((m) => [m.id, m.name]));
  const models = data.models.filter((d) => {
    const own = [...words(makers.get(d.maker) ?? ''), ...words(d.name)];
    return asked.every((q) => own.some((m) => matches(q, m)));
  });
  return { words: asked, models };
}

/**
 * Of `models`, those the query names in full: every word of the model's name is a word of the query. The words
 * "reMarkable Paper Pro" match the Paper Pro and the Paper Pro Move and name only the first in full.
 * @template {Model} M
 * @param {string} query
 * @param {M[]} models
 * @returns {M[]}
 */
export function namedInFull(query, models) {
  const asked = new Set(queryWords(query));
  return models.filter((d) => queryWords(d.name).every((w) => asked.has(w)));
}

/**
 * The models of `data` that match every word of `query`, at most MAX_MATCHES, in the data's order.
 * @param {string} query maker and model words, free text
 * @param { { makers: Maker[], models: Model[] } } data the device data (devices.json)
 * @returns { { words: string[], rows: Row[], total: number } } words: the words that counted; total: every match
 */
export function findModels(query, data) {
  const { words: asked, models } = matchingModels(query, data);
  const makers = new Map(data.makers.map((m) => [m.id, m.name]));
  return {
    words: asked,
    rows: models.slice(0, MAX_MATCHES).map((d) => ({ id: d.id, maker: makers.get(d.maker) ?? d.maker, model: d.name, width: d.pixels[0], height: d.pixels[1] })),
    total: models.length,
  };
}
