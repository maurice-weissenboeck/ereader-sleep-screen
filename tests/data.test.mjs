// The device data as published: every rule of src/devices.mjs holds, an entry carries no field the README does not
// explain, and the README states the data's counts. Run: npm test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { deviceProblems, makersLine } from '../src/devices.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(readFileSync(path.join(HERE, '..', 'data', 'devices.json'), 'utf8'));
const README = readFileSync(path.join(HERE, '..', 'README.md'), 'utf8');

const TOP = ['format', 'date', 'about', 'default', 'makers', 'models'];
const MAKER = ['id', 'name', 'way'];
const WAY = ['text', 'source'];
const MODEL = ['id', 'maker', 'name', 'short', 'pixels', 'ppi', 'colour', 'maker_way', 'source', 'source_type', 'origin', 'ppi_source', 'sources', 'source_note', 'covers'];
const SOURCE = ['url', 'how'];

test('the data keeps every rule of src/devices.mjs', () => {
  assert.deepEqual(deviceProblems(DATA), []);
});

test('the data carries only the fields listed here', () => {
  assert.deepEqual(Object.keys(DATA), TOP);
  for (const m of DATA.makers) {
    assert.deepEqual(Object.keys(m), MAKER, m.id);
    if (m.way !== null) assert.deepEqual(Object.keys(m.way), WAY, m.id);
  }
  for (const d of DATA.models) {
    assert.deepEqual(Object.keys(d).filter((k) => !MODEL.includes(k)), [], d.id);
    for (const s of d.sources ?? []) assert.deepEqual(Object.keys(s).filter((k) => !SOURCE.includes(k)), [], d.id);
  }
});

test('the README explains every field, in its section on the data', () => {
  const section = README.slice(README.indexOf('\n## The data\n'), README.indexOf('\n## The engine\n'));
  assert.ok(section.length > 0, 'the section "The data" comes before "The engine"');
  for (const field of new Set([...TOP, ...MAKER, ...WAY, ...MODEL, ...SOURCE])) {
    assert.ok(section.includes(`\`${field}\``), `README.md, "The data", does not explain \`${field}\``);
  }
});

test('the README states the counts of the data', () => {
  const stated = DATA.models.filter((d) => d.source_type !== 'third-party').length;
  const thirdParty = DATA.models.filter((d) => d.source_type === 'third-party');
  const read = thirdParty.filter((d) => d.sources.some((s) => s.how === 'read from the device')).length;
  // the README's lines are wrapped: a line end counts as a space
  const text = README.replace(/\s+/g, ' ');
  assert.ok(text.includes(`${DATA.models.length} models`));
  assert.ok(text.includes(`For ${stated} models`), `${stated} models carry a page of their maker`);
  assert.ok(text.includes(`those ${thirdParty.length} entries`), `${thirdParty.length} entries are third-party`);
  assert.ok(text.includes(`for ${read} of them`), `${read} of them carry a reading from the device`);
});

test('77 models from seven makers, the date a day', () => {
  assert.equal(DATA.models.length, 77);
  assert.equal(makersLine(DATA), 'Kindle, Kobo, BOOX, Supernote, PocketBook, tolino and reMarkable');
  assert.match(DATA.date, /^\d{4}-\d{2}-\d{2}$/);
});
