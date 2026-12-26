// The types the package ships. types/ is what TypeScript writes from the JSDoc types of src/ (tsconfig.types.json),
// data/devices.d.mts fits every entry of the data, and a small TypeScript project (consumer/use.mts) compiles against
// the packed package without allowJs, the way Node resolves it and the way a bundler does. No network: npm pack
// reads this folder only. Run: npm test.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const PACK = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/** @type {string} */
let dir;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ereader-sleep-screen-types-'));
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** What a careful project sets, without allowJs; skipLibCheck is off, so the package's declarations are checked too. */
const STRICT = { noEmit: true, strict: true, exactOptionalPropertyTypes: true, skipLibCheck: false, target: 'es2024', lib: ['es2024'], types: [] };

/**
 * Compiles one file of `folder` with its own tsconfig.json, which this writes.
 * @param {string} folder
 * @param {string} file
 * @param {Record<string, string>} module how modules are resolved
 */
function compiled(folder, file, module) {
  writeFileSync(path.join(folder, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...STRICT, ...module }, files: [file] }));
  return ran(process.execPath, [TSC, '--project', folder], folder);
}

/** Runs a program and gives its exit code and everything it printed. @param {string} program @param {string[]} args @param {string} cwd */
function ran(program, args, cwd) {
  const { status, stdout, stderr, error } = spawnSync(program, args, { cwd, encoding: 'utf8' });
  if (error) throw error;
  return { status, text: stdout + stderr };
}

test('types/ is what TypeScript writes from src/', () => {
  const out = path.join(dir, 'types');
  assert.deepEqual(ran(process.execPath, [TSC, '--project', 'tsconfig.types.json', '--outDir', out], ROOT), { status: 0, text: '' });
  const names = readdirSync(out).sort();
  assert.deepEqual(readdirSync(path.join(ROOT, 'types')).sort(), names, 'the same files: npm run types');
  for (const name of names) {
    assert.equal(readFileSync(path.join(ROOT, 'types', name), 'utf8'), readFileSync(path.join(out, name), 'utf8'), `types/${name}: npm run types`);
  }
});

test('data/devices.d.mts fits the data, entry by entry', () => {
  // written as a literal, so that TypeScript also refuses a field the type does not name
  writeFileSync(path.join(dir, 'data.mts'), `import type { DeviceData } from './devices.mjs';\nexport const data: DeviceData = ${readFileSync(path.join(ROOT, 'data', 'devices.json'), 'utf8')};\n`);
  copyFileSync(path.join(ROOT, 'data', 'devices.d.mts'), path.join(dir, 'devices.d.mts'));
  assert.deepEqual(compiled(dir, 'data.mts', { module: 'nodenext' }), { status: 0, text: '' });
});

test('every entry of "exports" names its types first', () => {
  for (const [entry, to] of Object.entries(PACK.exports)) {
    assert.deepEqual(Object.keys(to), ['types', 'default'], entry);
    assert.match(to.types, /\.d\.mts$/, entry);
  }
});

test('a TypeScript project uses the packed package without allowJs', () => {
  const packed = ran('npm', ['pack', '--ignore-scripts', '--pack-destination', dir], ROOT);
  assert.equal(packed.status, 0, packed.text);
  const project = path.join(dir, 'project');
  const modules = path.join(project, 'node_modules');
  mkdirSync(path.join(modules, PACK.name), { recursive: true });
  const unpacked = ran('tar', ['-xzf', path.join(dir, `${PACK.name}-${PACK.version}.tgz`), '--strip-components=1', '-C', path.join(modules, PACK.name)], dir);
  assert.equal(unpacked.status, 0, unpacked.text);
  symlinkSync(path.join(ROOT, 'node_modules', 'fflate'), path.join(modules, 'fflate'), 'dir');
  writeFileSync(path.join(project, 'package.json'), '{ "private": true, "type": "module" }\n');
  copyFileSync(path.join(ROOT, 'tests', 'consumer', 'use.mts'), path.join(project, 'use.mts'));

  for (const module of [{ module: 'nodenext' }, { module: 'esnext', moduleResolution: 'bundler' }]) {
    assert.deepEqual(compiled(project, 'use.mts', module), { status: 0, text: '' }, JSON.stringify(module));
  }

  // the same file runs: what the types name is there
  const run = ran(process.execPath, ['--input-type=module', '--eval', `
    import * as engine from '${PACK.name}';
    import * as devices from '${PACK.name}/devices';
    import * as find from '${PACK.name}/find';
    import data from '${PACK.name}/data/devices.json' with { type: 'json' };
    console.log(JSON.stringify([typeof engine.pngOf, typeof devices.deviceProblems, typeof find.findModels, data.models.length]));
  `], project);
  assert.equal(run.status, 0, run.text);
  assert.deepEqual(JSON.parse(run.text), ['function', 'function', 'function', JSON.parse(readFileSync(path.join(ROOT, 'data', 'devices.json'), 'utf8')).models.length]);
});
