// The rules of the device data (data/devices.json). The site refuses to build the page when one is broken, so a
// model without a source can never reach the page; tests/data.test.mjs runs the same checks on the published data.

/** The pixels one side of a screen may have. */
export const SIDE = Object.freeze({ min: 200, max: 4000 });

/** Where a ppi comes from: the maker states it, it follows from the maker's pixels and diagonal, or third parties state it. */
export const PPI_ORIGINS = Object.freeze(['maker', 'calculated', 'third-party']);
/** How a third-party source knows the size, where it is more than a list: an owner read it on the running device. */
export const READ_FROM_DEVICE = 'read from the device';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const URL_RE = /^https:\/\/[^\s"<>]+$/;

/**
 * @param {any} data the parsed devices.json
 * @returns {string[]} what is wrong, empty when nothing is
 */
export function deviceProblems(data) {
  const problems = [];
  if (!data || data.format !== 1 || !Array.isArray(data.makers) || !Array.isArray(data.models)) return ['devices.json: not format 1 with makers and models'];
  const makerIds = new Set();
  for (const m of data.makers) {
    if (!ID.test(m.id ?? '') || makerIds.has(m.id)) problems.push(`maker ${m.id}: no id, or twice`);
    makerIds.add(m.id);
    if (typeof m.name !== 'string' || !m.name) problems.push(`maker ${m.id}: no name`);
    if (m.way !== null) {
      if (typeof m.way?.text !== 'string' || !m.way.text.endsWith('.')) problems.push(`maker ${m.id}: way without a sentence`);
      if (!URL_RE.test(m.way?.source ?? '')) problems.push(`maker ${m.id}: way without a source URL`);
    }
  }
  const ids = new Set();
  for (const d of data.models) {
    const at = `model ${d.id ?? '?'}`;
    if (!ID.test(d.id ?? '') || ids.has(d.id)) problems.push(`${at}: no id, or twice`);
    ids.add(d.id);
    if (!makerIds.has(d.maker)) problems.push(`${at}: maker ${d.maker} is not in makers`);
    for (const key of ['name', 'short', 'source_type']) if (typeof d[key] !== 'string' || !d[key].trim()) problems.push(`${at}: no ${key}`);
    if (!URL_RE.test(d.source ?? '')) problems.push(`${at}: no source URL`);
    const [w, h] = Array.isArray(d.pixels) ? d.pixels : [];
    if (!(Number.isInteger(w) && Number.isInteger(h) && w >= SIDE.min && h <= SIDE.max && w <= h)) problems.push(`${at}: pixels must be two whole numbers, width first and not larger than height`);
    if (!(Number.isInteger(d.ppi) && d.ppi >= 100 && d.ppi <= 400)) problems.push(`${at}: no ppi`);
    if (typeof d.colour !== 'boolean') problems.push(`${at}: colour is not true or false`);
    // maker_way is absent or false (the maker's way does not hold for this model)
    if ('maker_way' in d && d.maker_way !== false) problems.push(`${at}: maker_way is neither absent nor false`);
    if (!Array.isArray(d.covers) || d.covers.length === 0 || !d.covers.every((/** @type {unknown} */ c) => typeof c === 'string' && c.trim())) problems.push(`${at}: covers nothing, or something without a name`);
    if (!PPI_ORIGINS.includes(d.origin?.ppi)) problems.push(`${at}: origin.ppi is none of ${PPI_ORIGINS.join(', ')}`);
    if (d.source_type === 'third-party') {
      /** @type {any[]} the parsed sources, not yet checked */
      const sources = Array.isArray(d.sources) ? d.sources : [];
      // two sources are two addresses: the same page twice is one source
      const distinct = new Set(sources.map((s) => s.url));
      if (distinct.size < 2 || !sources.every((s) => URL_RE.test(s.url ?? ''))) problems.push(`${at}: a third-party size needs two sources, each with a URL`);
      // source stays the one page a reader opens first: the first of the sources
      if (d.source !== sources[0]?.url) problems.push(`${at}: the source of a third-party entry is the first of its sources`);
      if (!sources.every((s) => s.how === undefined || s.how === READ_FROM_DEVICE)) problems.push(`${at}: a source's how is absent or "${READ_FROM_DEVICE}"`);
      if (d.origin?.pixels !== 'third-party') problems.push(`${at}: third-party pixels must say so in origin`);
      // the maker states the ppi but not the pixels: the entry names the maker's page for the ppi
      if (d.origin?.ppi === 'maker' && !URL_RE.test(d.ppi_source ?? '')) problems.push(`${at}: a ppi from the maker beside third-party pixels needs ppi_source, the maker's page`);
      if (d.origin?.ppi === 'calculated') problems.push(`${at}: a calculated ppi needs the maker's diagonal, which a third-party entry does not have`);
    } else {
      if (d.origin?.pixels !== 'maker') problems.push(`${at}: pixels neither from the maker nor third-party`);
      if (d.origin?.ppi === 'third-party') problems.push(`${at}: a ppi from third parties beside the maker's pixels`);
    }
    if ('ppi_source' in d && !(d.source_type === 'third-party' && d.origin?.ppi === 'maker')) problems.push(`${at}: ppi_source belongs only to third-party pixels with the maker's ppi`);
  }
  if (!ids.has(data.default)) problems.push(`default ${data.default} is not a model`);
  for (const m of data.makers) if (!data.models.some((/** @type {any} */ d) => d.maker === m.id)) problems.push(`maker ${m.id} has no model`);
  return problems;
}

/**
 * The makers with at least one model, in the data's order, as the page names them: "A, B and C".
 * @param { { makers: import('./find.mjs').Maker[], models: import('./find.mjs').Model[] } } data the device data,
 *   checked by deviceProblems
 * @returns {string}
 */
export function makersLine(data) {
  const names = data.makers.filter((m) => data.models.some((d) => d.maker === m.id)).map((m) => m.name);
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
