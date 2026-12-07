// The README against the command and the data: the help it shows is the text --help prints, the list it shows is
// what --list prints, and its example entry is an entry of the data. Run: npm test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { listText, plan, usageText } from '../cli/args.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const README = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const DATA = JSON.parse(readFileSync(path.join(ROOT, 'data', 'devices.json'), 'utf8'));

/**
 * The fenced code blocks of a Markdown text: each with the language after its opening fence ('' for none) and its
 * text, every line with its line end.
 * @param {string} markdown
 */
function fencedBlocks(markdown) {
  /** @type { { language: string, text: string }[] } */
  const blocks = [];
  /** @type { { language: string, lines: string[] } | null } */
  let open = null;
  for (const line of markdown.split('\n')) {
    if (open === null) {
      const fence = /^```(\w*)$/.exec(line);
      if (fence) open = { language: fence[1], lines: [] };
    } else if (line === '```') {
      blocks.push({ language: open.language, text: open.lines.map((l) => `${l}\n`).join('') });
      open = null;
    } else {
      open.lines.push(line);
    }
  }
  return blocks;
}

const BLOCKS = fencedBlocks(README);
/** The blocks without a language: what the command prints. */
const PLAIN_BLOCKS = BLOCKS.filter((b) => b.language === '').map((b) => b.text);

test('the help in the README is the text --help prints', () => {
  assert.ok(PLAIN_BLOCKS.includes(usageText()));
});

test('the list in the README is what --list remarkable prints', () => {
  const listed = plan(['--list', 'remarkable'], DATA);
  assert.equal(listed.kind, 'list');
  assert.ok(listed.kind === 'list' && PLAIN_BLOCKS.includes(listText(listed.models)));
});

test('the example entry in the README is an entry of the data', () => {
  const shown = JSON.parse(BLOCKS.find((b) => b.language === 'json')?.text ?? 'null');
  assert.deepEqual(shown, DATA.models.find((/** @type {{ id: string }} */ d) => d.id === shown?.id));
});

test('the first command of the README and the answer below it are the command\'s', () => {
  const [, words] = /--device "([^"]+)"\n$/.exec(BLOCKS.find((b) => b.language === 'sh')?.text ?? '') ?? [];
  const made = plan(['photo.jpg', '--device', words ?? ''], DATA);
  assert.equal(made.kind, 'make');
  if (made.kind !== 'make') return;
  const [width, height] = made.device.pixels;
  assert.ok(PLAIN_BLOCKS.includes(`Wrote "${made.out}", ${width} x ${height} pixels for the ${made.device.name}.\n`));
});
