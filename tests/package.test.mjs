// The package files against the code: one version, a command that exists, exports that resolve, and a lock file for
// exactly the pinned dependencies. Run: npm test.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accessSync, constants, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { VERSION } from '../cli/args.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = (/** @type {string} */ file) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
const PACK = json('package.json');
const LOCK = json('package-lock.json');

test('package.json, the lock file and the command state one version', () => {
  assert.equal(PACK.version, VERSION);
  assert.equal(LOCK.version, VERSION);
  assert.equal(LOCK.packages[''].version, VERSION);
});

test('the command, every export and its types are files of the repository, and files the package ships', () => {
  const exported = Object.values(PACK.exports).flatMap((/** @type { { types: string, default: string } } */ e) => [e.types, e.default]);
  for (const file of [...Object.values(PACK.bin), ...exported]) {
    accessSync(path.join(ROOT, file), constants.R_OK);
    const top = file.replace(/^\.\//, '').split('/')[0];
    assert.ok(PACK.files.includes(top), `${file} is not under an entry of "files"`);
  }
  assert.match(readFileSync(path.join(ROOT, PACK.bin['ereader-sleep-screen']), 'utf8'), /^#!\/usr\/bin\/env node\n/);
});

test('every dependency is pinned to one version, and the lock file holds that version', () => {
  for (const [name, version] of Object.entries({ ...PACK.dependencies, ...PACK.devDependencies })) {
    assert.match(version, /^\d+\.\d+\.\d+$/, name);
    assert.equal(LOCK.packages[`node_modules/${name}`].version, version, name);
  }
});
