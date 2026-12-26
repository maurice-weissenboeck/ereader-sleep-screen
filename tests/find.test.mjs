// The matching of src/find.mjs, behind find_ereader_screen_size, the tool the page readmarky.com/tools/sleep-screen
// offers an AI agent in the browser, against the device data. Run: npm test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MAX_MATCHES, findModels, queryWords, words } from '../src/find.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(readFileSync(path.join(HERE, '..', 'data', 'devices.json'), 'utf8'));
const ids = (/** @type {string} */ query) => findModels(query, DATA).rows.map((r) => r.id);
const ofMaker = (/** @type {string} */ maker) => DATA.models.filter((d) => d.maker === maker).map((d) => d.id);

test('a model by its name, whatever the case and the spaces', () => {
  assert.deepEqual(ids('Kobo Libra Colour'), ['kobo-libra-colour']);
  assert.deepEqual(ids('  kobo   LIBRA colour '), ['kobo-libra-colour']);
  assert.deepEqual(ids('KOBO libra color'), ['kobo-libra-colour'], 'color is colour');
  assert.deepEqual(ids('kobo clara colour'), ['kobo-clara-colour'], 'Clara BW has no colour in its name');
});

test('"paperwhite" finds the three Paperwhites, newest first, a year the one of that year; "kindle scribe" the three Scribes', () => {
  const paperwhites = ['kindle-paperwhite-2024', 'kindle-paperwhite-2021', 'kindle-paperwhite-2018'];
  assert.deepEqual(ids('paperwhite'), paperwhites);
  assert.deepEqual(ids('Kindle Paperwhite'), paperwhites);
  assert.deepEqual(ids('kindle paperwhite 2021'), ['kindle-paperwhite-2021']);
  assert.deepEqual(ids('Paperwhite (2018)'), ['kindle-paperwhite-2018']);
  assert.deepEqual(ids('oasis 2019'), ['kindle-oasis-2017-2019']);
  assert.deepEqual(ids('kindle scribe'), ['kindle-scribe-2025', 'kindle-scribe-colorsoft', 'kindle-scribe-2022-2024']);
  assert.deepEqual(ids('kindle scribe 2022'), ['kindle-scribe-2022-2024']);
  assert.deepEqual(ids('scribe colorsoft'), ['kindle-scribe-colorsoft']);
  assert.deepEqual(ids('Amazon Kindle Scribe'), ids('kindle scribe'), 'Amazon counts as Kindle');
});

test('"go 10.3" finds the three BOOX Go 10.3, and a number matches the whole part of a decimal', () => {
  const go103 = ['boox-go-10-3', 'boox-go-10-3-gen2', 'boox-go-10-3-gen2-lumi'];
  assert.deepEqual(ids('go 10.3'), go103);
  assert.deepEqual(ids('BOOX Go 10,3'), go103, 'a decimal comma');
  assert.deepEqual(ids('boox go 10'), go103);
  assert.deepEqual(ids('go 10.3 gen 2'), go103.slice(1));
  assert.deepEqual(ids('Go 10.3 Gen II Lumi'), ['boox-go-10-3-gen2-lumi']);
  assert.deepEqual(ids('go 7'), ['boox-go-7', 'boox-go-color-7-gen2', 'boox-go-color-7']);
});

test('letters and digits are parted, and numbers match whole', () => {
  assert.deepEqual(ids('note air6'), ['boox-note-air6-c']);
  assert.deepEqual(ids('Note Air 5 C'), ['boox-note-air5-c']);
  assert.deepEqual(ids('elipsa 2e'), ['kobo-elipsa-2e']);
  assert.deepEqual(ids('reMarkable 2'), ['remarkable-2']);
  assert.deepEqual(ids('inkpad eo 2'), ['pocketbook-inkpad-eo-2']);
  assert.deepEqual(ids('palma 2'), ['boox-palma-2-pro', 'boox-palma-2']);
  assert.deepEqual(ids('palma 2 pro'), ['boox-palma-2-pro']);
  assert.deepEqual(ids('boox mira'), ['boox-mira-pro', 'boox-mira-pro-color']);
  assert.deepEqual(ids('Mira Pro colour'), ['boox-mira-pro-color'], 'colour is color');
  assert.deepEqual(ids('tolino shine 5th generation'), ['tolino-shine-5']);
});

test('a maker alone lists its models, at most eight, and says how many there are', () => {
  assert.deepEqual(ids('tolino'), ofMaker('tolino'));
  assert.deepEqual(ids('Kobo'), ofMaker('kobo').slice(0, MAX_MATCHES));
  assert.deepEqual(ids('rakuten kobo'), ofMaker('kobo').slice(0, MAX_MATCHES));
  assert.deepEqual(ids('reMarkable'), ofMaker('remarkable'));
  const boox = findModels('boox', DATA);
  assert.equal(boox.total, ofMaker('boox').length);
  assert.ok(boox.total > MAX_MATCHES);
  assert.deepEqual(boox.rows.map((r) => r.id), ofMaker('boox').slice(0, MAX_MATCHES));
  assert.deepEqual(ids('Onyx'), ofMaker('boox').slice(0, MAX_MATCHES));
});

test('a row holds id, maker, model and the upright size, as the list readmarky.com/tools/sleep-screen/screens.json does', () => {
  assert.deepEqual(findModels('kobo libra colour', DATA).rows, [{ id: 'kobo-libra-colour', maker: 'Kobo', model: 'Kobo Libra Colour', width: 1264, height: 1680 }]);
  for (const row of findModels('pocketbook', DATA).rows) assert.ok(row.width < row.height, row.id);
});

test('words that name no model are left out; a word no model has finds nothing', () => {
  assert.deepEqual(ids('the screen size of my Kobo Sage e-reader'), ['kobo-sage']);
  assert.deepEqual(queryWords('the screen size of my Kobo Sage e-reader'), ['kobo', 'sage']);
  assert.deepEqual(ids('kindle typewriter'), []);
  assert.deepEqual(ids('Nook GlowLight 4'), []);
  assert.deepEqual(findModels('e-reader', DATA), { words: [], rows: [], total: 0 });
  assert.deepEqual(findModels('', DATA), { words: [], rows: [], total: 0 });
});

test('a short word matches whole, a longer one the start of a word', () => {
  assert.deepEqual(ids('kindle color'), ['kindle-colorsoft', 'kindle-scribe-colorsoft']);
  assert.deepEqual(ids('pa'), [], 'two letters match only a whole word');
  assert.deepEqual(ids('paper pro'), ['remarkable-paper-pro', 'remarkable-paper-pro-move']);
  assert.deepEqual(ids('q'), ['pocketbook-q']);
});

test('the words of a text', () => {
  assert.deepEqual(words('BOOX Go 10.3 (Gen II) Lumi'), ['boox', 'go', '10.3', 'gen', '2', 'lumi']);
  assert.deepEqual(words('Kobo Clara Colour'), ['kobo', 'clara', 'color']);
  assert.deepEqual(words('Tolino Vision Cölor.'), ['tolino', 'vision', 'color']);
});
