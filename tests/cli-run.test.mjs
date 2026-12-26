// The command ereader-sleep-screen (cli/main.mjs) on files in memory: the PNG it writes is the engine's for the same
// pixels, byte for byte; where it goes (the default name, --out, standard output) and where it may not, asked before
// the work; how much of the picture it reads; what it refuses, in one sentence each, and its exit codes; the bytes of
// one case pinned. Then the file functions of cli/files.mjs on a fresh folder: the replace when the name of its part
// file is taken or too long, the sync before its rename, and what is at a path. At the end the executable itself
// (cli/bin.mjs) runs in child processes on fresh folders: a PNG written, refused and overwritten, a folder, a name
// that ends with a slash, a folder that is not there, the picture itself, a symbolic link to a file or to a folder as
// the output, a folder reached through a symbolic link, files at the name out.png.part, a part file's name too long, a
// write that fails, a file without an end, and readers of stdout and stderr that have gone before the command writes.
// The input pictures are PNGs from the engine's own writer, which the decoder reads exactly.
// Run: npm test, which runs the files one after the other.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import * as fflate from 'fflate';
import sharp from 'sharp';

import { listJson, listText, plan, quote, usageText } from '../cli/args.mjs';
import { NOT_READABLE, decode } from '../cli/decode.mjs';
import { entry, partName, replace } from '../cli/files.mjs';
import { EXIT, run } from '../cli/main.mjs';
import { LIMITS, REFUSALS, encodePng, newView, pngOf, prepareSource, rgbaOf, run as drive } from '../src/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(readFileSync(path.join(HERE, '..', 'data', 'devices.json'), 'utf8'));
const BIN = path.join(HERE, '..', 'cli', 'bin.mjs');

/** A picture with smooth steps and fine detail, w x h, RGB: a diagonal gradient, a ring and a checkered corner. */
function picture(width, height) {
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 3;
      const ring = Math.abs(Math.hypot(x - width / 2, y - height / 2) - Math.min(width, height) / 3) < 3;
      const check = x < width / 5 && y < height / 5 && ((x >> 2) + (y >> 2)) % 2 === 0;
      data[p] = ring ? 20 : check ? 240 : Math.floor((x * 255) / width);
      data[p + 1] = ring ? 20 : check ? 240 : Math.floor((y * 255) / height);
      data[p + 2] = ring ? 200 : check ? 240 : 255 - Math.floor(((x + y) * 255) / (width + height));
    }
  }
  return { data, width, height, channels: /** @type {3} */ (3) };
}

const IMAGE = picture(64, 48);
/** The input file: the picture as a PNG from the engine's writer. */
const INPUT = drive(encodePng(IMAGE, fflate));
/** The engine's source for the same pixels, as the page's worker prepares it. */
const SOURCE = prepareSource(rgbaOf(IMAGE).data, IMAGE.width, IMAGE.height);
/** A small screen, so that each run is quick. */
const SMALL = ['--size', '200x267'];
const SMALL_GREY = { pixels: [200, 267], colour: false };
/** The PNG for the input on the small screen, with every default. */
const WANT = pngOf(SOURCE, newView(), SMALL_GREY, 'dither', fflate);
/** The default name of that PNG. */
const OUT = 'marky-sleep-200x267.png';
/** Bytes of a file that was there before. */
const OLD = new Uint8Array([1, 2, 3]);
/** How much of the picture the command asks for: one byte more than the page takes. */
const MOST = LIMITS.maxBytes + 1;

/** @param {string} code @param {string} [path] the file the error names */
const fsError = (code, path) => Object.assign(new Error(`${code}: test`), path === undefined ? { code } : { code, path });

/** The folders in memory: the current one, and out. */
const FOLDERS = new Set(['.', 'out']);

/**
 * Files in memory for run(), what it wrote to stdout and stderr, and what it asked of the files, in order. A file has
 * one name in memory, so sameFile is the same name of a file that is there; the folders are FOLDERS.
 * @param {Record<string, Uint8Array>} files
 * @param {Partial<import('../cli/main.mjs').Io>} [instead] parts of io to replace; what they are asked is not noted
 */
function world(files, instead = {}) {
  const store = new Map(Object.entries(files));
  /** @type {(string | Uint8Array)[]} */
  const stdout = [];
  /** @type {string[]} */
  const stderr = [];
  /** @type {(string | number | boolean)[][]} */
  const asked = [];
  /** @type {import('../cli/main.mjs').Io} */
  const io = {
    data: DATA,
    paths: 'posix',
    stdout: async (chunk) => {
      stdout.push(chunk);
    },
    stderr: async (text) => {
      stderr.push(text);
    },
    readFile: async (file, most) => {
      asked.push(['readFile', file, most]);
      const bytes = store.get(file);
      if (bytes === undefined) throw fsError('ENOENT');
      return bytes.subarray(0, most);
    },
    writeFile: async (file, bytes, { overwrite }) => {
      asked.push(['writeFile', file, overwrite]);
      if (!overwrite && store.has(file)) throw fsError('EEXIST');
      store.set(file, bytes);
    },
    entry: async (file) => {
      asked.push(['entry', file]);
      return store.has(file) ? 'file' : 'none';
    },
    isFolder: async (file) => {
      asked.push(['isFolder', file]);
      return FOLDERS.has(file);
    },
    sameFile: async (a, b) => {
      asked.push(['sameFile', a, b]);
      return a === b && store.has(a);
    },
    ...instead,
  };
  return { io, store, stdout, stderr, asked };
}

/** Runs the command in a world with the input picture; its exit code and the world after it. @param {string[]} argv */
async function runOn(argv, instead = {}, files = { 'in.png': INPUT }) {
  const w = world(files, instead);
  const code = await run(argv, w.io);
  return { code, ...w };
}

describe('the PNG', () => {
  test("the engine's PNG for the same pixels, under the engine's file name; one line on stderr, nothing on stdout", async () => {
    const { code, store, stdout, stderr } = await runOn(['in.png', ...SMALL]);
    assert.equal(code, EXIT.done);
    assert.deepEqual(store.get(OUT), WANT);
    assert.deepEqual(stdout, []);
    assert.deepEqual(stderr, [`Wrote "${OUT}", 200 x 267 pixels.\n`]);
  });

  test('every option reaches the engine: the colour tone, whole, zoom, centre, turned, the name given', async () => {
    const argv = ['in.png', ...SMALL, '--colour-screen', '-t', 'colour', '--fit', 'whole', '--zoom', '2', '--at', '0.25,0.75', '--turn', '-o', 'screen.png'];
    const { code, store, stderr } = await runOn(argv);
    assert.equal(code, EXIT.done);
    const view = { zoom: 2, cx: 0.25, cy: 0.75, fit: /** @type {'whole'} */ ('whole'), turned: true };
    assert.deepEqual(store.get('screen.png'), pngOf(SOURCE, view, { pixels: [200, 267], colour: true }, 'colour', fflate));
    assert.deepEqual(stderr, ['Wrote "screen.png", 267 x 200 pixels.\n']);
  });

  test('the line on stderr names the file in quotes, on one line whatever the name holds', async () => {
    const { code, stderr } = await runOn(['in.png', ...SMALL, '-o', 'two\nlines.png']);
    assert.equal(code, EXIT.done);
    assert.deepEqual(stderr, ['Wrote "two\\nlines.png", 200 x 267 pixels.\n']);
  });

  test('--out - writes the PNG to stdout and nothing else; no file is written', async () => {
    const { code, store, stdout, stderr } = await runOn(['in.png', ...SMALL, '--out', '-']);
    assert.equal(code, EXIT.done);
    assert.deepEqual(stdout, [WANT]);
    assert.deepEqual([...store.keys()], ['in.png']);
    assert.deepEqual(stderr, ['Wrote the PNG to standard output, 200 x 267 pixels.\n']);
  });

  test("the line on stderr has the model's name when the screen is a model in the list", async () => {
    const { code, store, stderr } = await runOn(['in.png', '-d', 'kobo-sage']);
    assert.equal(code, EXIT.done);
    assert.deepEqual(store.get('marky-sleep-1440x1920.png'), pngOf(SOURCE, newView(), { pixels: [1440, 1920], colour: false }, 'dither', fflate));
    assert.deepEqual(stderr, ['Wrote "marky-sleep-1440x1920.png", 1440 x 1920 pixels for the Kobo Sage.\n']);
  });
});

describe('the output, asked about before the work', () => {
  test('nothing there, in a folder that is there: the picture is read, at most one byte more than the page takes, and the PNG written', async () => {
    const { code, asked } = await runOn(['in.png', ...SMALL]);
    assert.equal(code, EXIT.done);
    assert.deepEqual(asked, [['entry', OUT], ['isFolder', '.'], ['readFile', 'in.png', MOST], ['writeFile', OUT, false]]);
    const inOut = await runOn(['in.png', ...SMALL, '-o', 'out/screen.png']);
    assert.equal(inOut.code, EXIT.done);
    assert.deepEqual(inOut.asked, [['entry', 'out/screen.png'], ['isFolder', 'out'], ['readFile', 'in.png', MOST], ['writeFile', 'out/screen.png', false]]);
  });

  test('a folder to put it in that is not there, with or without --force: refused before the picture is read', async () => {
    for (const force of [[], ['--force']]) {
      const { code, stderr, store, asked } = await runOn(['in.png', ...SMALL, '-o', 'missing/screen.png', ...force]);
      assert.equal(code, EXIT.failed);
      assert.deepEqual(stderr, ['"missing/screen.png" cannot be written: there is no folder "missing".\n']);
      assert.deepEqual(asked, [['entry', 'missing/screen.png'], ['isFolder', 'missing']]);
      assert.deepEqual([...store.keys()], ['in.png']);
    }
  });

  test('a folder, with or without --force: refused first, nothing else asked', async () => {
    for (const force of [[], ['--force']]) {
      const { code, stderr, asked } = await runOn(['in.png', ...SMALL, '-o', 'out', ...force], { entry: async () => 'folder' });
      assert.equal(code, EXIT.failed);
      assert.deepEqual(stderr, ['"out" is a folder; --out takes a file.\n']);
      assert.deepEqual(asked, []);
    }
  });

  test('a name that ends with a separator of the rules of paths io gives: an error in the arguments, nothing asked', async () => {
    for (const [paths, out, word] of [['posix', 'newdir/', 'slash'], ['windows', 'newdir/', 'slash'], ['windows', 'newdir\\', 'backslash']]) {
      for (const force of [[], ['--force']]) {
        const { code, stderr, store, asked } = await runOn(['in.png', ...SMALL, `--out=${out}`, ...force], { paths: /** @type {any} */ (paths) });
        assert.equal(code, EXIT.usage, `${paths} ${out}`);
        assert.deepEqual(stderr, [`${quote(out)} ends with a ${word}, so it names a folder; --out takes a file.\n`]);
        assert.deepEqual(asked, []);
        assert.deepEqual([...store.keys()], ['in.png']);
      }
    }
    // by the rules of POSIX a backslash is a character of the name
    const { code, store } = await runOn(['in.png', ...SMALL, '-o', 'newdir\\']);
    assert.equal(code, EXIT.done);
    assert.deepEqual(store.get('newdir\\'), WANT);
  });

  test('the picture itself, with or without --force: refused next, before a file that is there counts', async () => {
    for (const force of [[], ['--force']]) {
      const { code, stderr, store, asked } = await runOn(['in.png', ...SMALL, '-o', 'in.png', ...force]);
      assert.equal(code, EXIT.failed);
      assert.deepEqual(stderr, ['"in.png" is the picture itself; give another file with --out.\n']);
      assert.deepEqual(asked, [['entry', 'in.png'], ['sameFile', 'in.png', 'in.png']]);
      assert.equal(store.get('in.png'), INPUT);
    }
  });

  test('a file that is there: refused last without --force, before the picture is read; overwritten with --force', async () => {
    const files = { 'in.png': INPUT, [OUT]: OLD };
    const refused = await runOn(['in.png', ...SMALL], {}, files);
    assert.equal(refused.code, EXIT.failed);
    assert.deepEqual(refused.stderr, [`"${OUT}" already exists; --force overwrites it.\n`]);
    assert.deepEqual(refused.asked, [['entry', OUT], ['sameFile', 'in.png', OUT]]);
    assert.deepEqual(refused.store.get(OUT), OLD);

    const forced = await runOn(['in.png', ...SMALL, '--force'], {}, files);
    assert.equal(forced.code, EXIT.done);
    assert.deepEqual(forced.asked, [['entry', OUT], ['sameFile', 'in.png', OUT], ['readFile', 'in.png', MOST], ['writeFile', OUT, true]]);
    assert.deepEqual(forced.store.get(OUT), WANT);
  });

  test('a file that appears between the check and the write is not overwritten either', async () => {
    const { code, store, stderr } = await runOn(['in.png', ...SMALL], { entry: async () => 'none' }, { 'in.png': INPUT, [OUT]: OLD });
    assert.equal(code, EXIT.failed);
    assert.deepEqual(stderr, [`"${OUT}" already exists; --force overwrites it.\n`]);
    assert.deepEqual(store.get(OUT), OLD);
  });

  test('nothing is asked about the output for --out -', async () => {
    const { code, asked } = await runOn(['in.png', ...SMALL, '-o', '-']);
    assert.equal(code, EXIT.done);
    assert.deepEqual(asked, [['readFile', 'in.png', MOST]]);
  });
});

describe('the work fails: one sentence on stderr, exit 1, nothing on stdout', () => {
  /** @param {string[]} argv @param {string} sentence */
  async function failsWith(argv, sentence, instead = {}, files = { 'in.png': INPUT }) {
    const { code, stdout, stderr, store, asked } = await runOn(argv, instead, files);
    assert.equal(code, EXIT.failed, sentence);
    assert.deepEqual(stderr, [`${sentence}\n`]);
    assert.deepEqual(stdout, []);
    return { store, asked };
  }

  test('the picture cannot be read: missing, a folder, not permitted, another error of the file system', async () => {
    await failsWith(['nope.jpg', ...SMALL], 'There is no file "nope.jpg".');
    const reading = (/** @type {string} */ code) => ({ readFile: async () => Promise.reject(fsError(code)) });
    await failsWith(['in.png', ...SMALL], '"in.png" is a folder, not a picture.', reading('EISDIR'));
    await failsWith(['in.png', ...SMALL], 'Reading "in.png" is not permitted.', reading('EACCES'));
    await failsWith(['in.png', ...SMALL], 'Reading "in.png" is not permitted.', reading('EPERM'));
    await failsWith(['in.png', ...SMALL], '"in.png" cannot be read (EIO).', reading('EIO'));
  });

  test("the file is not a picture, with the page's sentence; a damaged picture, with the command's", async () => {
    await failsWith(['notes.txt', ...SMALL], REFUSALS['not-a-picture'], {}, { 'notes.txt': new TextEncoder().encode('a shopping list') });
    await failsWith(['cut.png', ...SMALL], NOT_READABLE, {}, { 'cut.png': INPUT.subarray(0, 45) });
  });

  test("a file larger than the page takes is read only up to one byte more, and refused with the page's sentence", async () => {
    const long = new Uint8Array(LIMITS.maxBytes + 4096);
    long.set(INPUT);
    const { asked } = await failsWith(['long.png', ...SMALL], REFUSALS['too-large'], {}, { 'long.png': long });
    assert.deepEqual(asked, [['entry', OUT], ['isFolder', '.'], ['readFile', 'long.png', MOST]]);
  });

  test('the PNG cannot be written: no folder, a folder, not permitted, another error of the file system', async () => {
    // a folder that goes away, or a file or folder that appears, after the check comes as the write's error
    const writing = (/** @type {string} */ code) => ({ writeFile: async () => Promise.reject(fsError(code)) });
    const out = ['in.png', ...SMALL, '-o', 'out/screen.png'];
    for (const code of ['ENOENT', 'ENOTDIR']) await failsWith(out, '"out/screen.png" cannot be written: there is no folder "out".', writing(code));
    await failsWith(out, '"out/screen.png" is a folder; --out takes a file.', writing('EISDIR'));
    for (const code of ['EACCES', 'EPERM', 'EROFS']) await failsWith(out, 'Writing "out/screen.png" is not permitted.', writing(code));
    const { store } = await failsWith(out, '"out/screen.png" cannot be written (ENOSPC).', writing('ENOSPC'));
    assert.deepEqual([...store.keys()], ['in.png']);
  });

  test('with --force, something at the name the PNG is written to first: that name in the sentence', async () => {
    const taken = { writeFile: async () => Promise.reject(fsError('EEXIST', 'out/screen.png.4242.part')) };
    const out = ['in.png', ...SMALL, '-o', 'out/screen.png', '--force'];
    await failsWith(out, '"out/screen.png.4242.part" is in the way: the PNG is written there before it replaces "out/screen.png".', taken);
    // an EEXIST that names no file cannot be put in words, and says its code
    await failsWith(out, '"out/screen.png" cannot be written (EEXIST).', { writeFile: async () => Promise.reject(fsError('EEXIST')) });
  });

  test("with --force, the name the PNG is written to first too long for the folder: that name in the sentence", async () => {
    const long = { writeFile: async () => Promise.reject(fsError('ENAMETOOLONG', 'out/screen.png.4242.part')) };
    await failsWith(['in.png', ...SMALL, '-o', 'out/screen.png', '--force'], 'The name "out/screen.png.4242.part" is too long: the PNG is written there before it replaces "out/screen.png".', long);
    // the output's own name too long, or no name in the error, or no --force: the general sentence
    const own = { writeFile: async () => Promise.reject(fsError('ENAMETOOLONG', 'out/screen.png')) };
    await failsWith(['in.png', ...SMALL, '-o', 'out/screen.png', '--force'], '"out/screen.png" cannot be written (ENAMETOOLONG).', own);
    const nameless = { writeFile: async () => Promise.reject(fsError('ENAMETOOLONG')) };
    await failsWith(['in.png', ...SMALL, '-o', 'out/screen.png', '--force'], '"out/screen.png" cannot be written (ENAMETOOLONG).', nameless);
    await failsWith(['in.png', ...SMALL, '-o', 'out/screen.png'], '"out/screen.png" cannot be written (ENAMETOOLONG).', own);
  });

  test('standard output cannot be written (the reader has gone): for the PNG and for text', async () => {
    const closed = { stdout: async () => Promise.reject(fsError('EPIPE')) };
    for (const argv of [['in.png', ...SMALL, '-o', '-'], ['--list'], ['--help'], ['--version']]) {
      const { code, stderr } = await runOn(argv, closed);
      assert.equal(code, EXIT.failed, argv.join(' '));
      assert.deepEqual(stderr, ['Cannot write to standard output (EPIPE).\n'], argv.join(' '));
    }
  });

  test("an error that is not the file system's is a mistake of the program, and is thrown on", async () => {
    const broken = world({ 'in.png': INPUT }, { readFile: async () => Promise.reject(new TypeError('a bug')) });
    await assert.rejects(run(['in.png', ...SMALL], broken.io), /a bug/);
  });
});

describe('the arguments', () => {
  test('a mistake: its sentence on stderr, exit 2, nothing on stdout, nothing asked of the files', async () => {
    for (const argv of [['--bogus'], ['in.png'], ['in.png', '-d', 'tolino shine'], ['in.png', ...SMALL, '--zoom', '9']]) {
      const { code, stdout, stderr, asked } = await runOn(argv);
      const want = /** @type {any} */ (plan(argv, DATA));
      assert.equal(want.kind, 'usage');
      assert.equal(code, EXIT.usage, argv.join(' '));
      assert.deepEqual(stderr, [`${want.message}\n`]);
      assert.deepEqual(stdout, []);
      assert.deepEqual(asked, []);
    }
  });

  test('--help, --version and --list print to stdout, exit 0, nothing on stderr', async () => {
    const cases = [
      [['--help'], usageText()],
      [['--version'], '1.1.0\n'],
      [['--list'], listText(/** @type {any} */ (plan(['--list'], DATA)).models)],
      [['--list', 'kobo', '--json'], listJson(/** @type {any} */ (plan(['--list', 'kobo'], DATA)).models)],
    ];
    for (const [argv, text] of cases) {
      const { code, stdout, stderr } = await runOn(/** @type {string[]} */ (argv));
      assert.equal(code, EXIT.done);
      assert.deepEqual(stdout, [text]);
      assert.deepEqual(stderr, []);
    }
  });
});

// The first 16 hex digits of the sha256 of the PNG in the test below: a picture of 320 x 240, read exactly, for the
// Kobo Libra Colour in the default tone. A change of the resampling, the tone Dithered, the PNG writer or fflate
// changes it (the engine's own pin of that tone changes with it); a change of sharp cannot, because the decode of an
// opaque PNG of this size computes nothing.
const PINNED = 'cc521e2c8b21df71';

describe('the same picture gives the same bytes', () => {
  test('the decode is exact, the PNG is the engine\'s, twice the same; the bytes of one case are pinned', async () => {
    const image = picture(320, 240);
    const input = drive(encodePng(image, fflate));
    // first the premise: the decoder gives exactly the picture's pixels
    const decoded = await decode(input);
    assert.equal(decoded.kind, 'picture');
    assert.equal(Buffer.compare(Buffer.from(/** @type {any} */ (decoded).rgba), Buffer.from(rgbaOf(image).data)), 0);
    const first = await runOn(['in.png', '-d', 'kobo-libra-colour'], {}, { 'in.png': input });
    const second = await runOn(['in.png', '-d', 'kobo-libra-colour'], {}, { 'in.png': input });
    const png = first.store.get('marky-sleep-1264x1680.png');
    assert.ok(png);
    assert.deepEqual(png, pngOf(prepareSource(rgbaOf(image).data, 320, 240), newView(), { pixels: [1264, 1680], colour: true }, 'dither', fflate));
    assert.deepEqual(second.store.get('marky-sleep-1264x1680.png'), png);
    const hash = createHash('sha256').update(png).digest('hex').slice(0, 16);
    assert.equal(hash, PINNED, `the pinned hash is ${PINNED}, these bytes give ${hash}`);
    // node:zlib, which shares no code with fflate, inflates it: 1680 rows of a filter byte and 1264 grey samples
    assert.equal(inflated(png).length, 1680 * (1 + 1264));
  });

  test('a night sky in Black and white for the Kindle (2019): a PNG that node:zlib inflates, the engine\'s', async () => {
    // the night sky of engine.test.mjs (nightSky), as RGB; fflate 0.8.3's streaming Zlib wrote a stream for this
    // screen that refers back before its start (the code audit of 2026-12-15, F4-1)
    const [width, height] = [900, 1200];
    const rgb = new Uint8Array(width * height * 3);
    for (let p = 0; p < rgb.length; p += 3) rgb.set([5, 6, 10], p);
    let s = 5;
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) >>> 16) / 65536;
    for (let k = 0; k < 400; k++) {
      const cx = Math.floor(rnd() * width);
      const cy = Math.floor(rnd() * height);
      const r = 1 + rnd() * 2;
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(height - 1, Math.ceil(cy + r)); y++) {
        for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(width - 1, Math.ceil(cx + r)); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) rgb.set([255, 255, 255], (y * width + x) * 3);
        }
      }
    }
    // the input from sharp's PNG writer, not from the engine's
    const input = new Uint8Array(await sharp(rgb, { raw: { width, height, channels: 3 } }).png().toBuffer());
    const { code, store } = await runOn(['in.png', '-d', 'kindle-2019', '-t', 'bw'], {}, { 'in.png': input });
    assert.equal(code, EXIT.done);
    const png = store.get('marky-sleep-600x800.png');
    assert.ok(png);
    assert.equal(inflated(png).length, 800 * (1 + 600));
    const image = { data: rgb, width, height, channels: /** @type {3} */ (3) };
    assert.deepEqual(png, pngOf(prepareSource(rgbaOf(image).data, width, height), newView(), { pixels: [600, 800], colour: false }, 'bw', fflate));
  });
});

/**
 * The zlib stream of a PNG (its IDAT chunks' data, joined) inflated by node:zlib, which throws for a stream that is
 * not valid.
 * @param {Uint8Array} png
 */
function inflated(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  /** @type {Uint8Array[]} */
  const idat = [];
  for (let at = 8; at < png.length; at += 12 + view.getUint32(at)) {
    if (String.fromCharCode(...png.subarray(at + 4, at + 8)) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + view.getUint32(at)));
  }
  return inflateSync(Buffer.concat(idat));
}

/**
 * Runs `body` in a fresh folder under the system's temporary folder with the input picture as in.png, then removes
 * the folder with all it holds. The removal takes a symbolic link away without following it, so nothing outside the
 * folder goes. When `body` fails, its error is what this throws, whatever the removal does; a removal that fails
 * after a `body` that passed fails the test.
 * @param {(folder: string) => unknown} body
 */
async function inFreshFolder(body) {
  const folder = mkdtempSync(path.join(tmpdir(), 'ereader-sleep-screen-test-'));
  /** @type { { kind: 'passed' } | { kind: 'failed', error: unknown } } */
  let outcome;
  try {
    writeFileSync(path.join(folder, 'in.png'), INPUT);
    await body(folder);
    outcome = { kind: 'passed' };
  } catch (error) {
    outcome = { kind: 'failed', error };
  }
  try {
    rmSync(folder, { recursive: true });
  } catch (error) {
    if (outcome.kind === 'passed') throw error;
  }
  if (outcome.kind === 'failed') throw outcome.error;
}

/** The bytes of a file. @param {string} folder @param {string} name */
const bytesOf = (folder, name) => new Uint8Array(readFileSync(path.join(folder, name)));

/** The names in a folder, sorted. @param {string} folder */
const namesIn = (folder) => readdirSync(folder).sort();

describe('the fresh folder of these tests', () => {
  test("the folder goes with all it holds, a symbolic link without what it points to; the test's own error stays", () =>
    // a second fresh folder stands for what lies outside
    inFreshFolder(async (outside) => {
      writeFileSync(path.join(outside, 'kept.txt'), OLD);
      /** @type {string | undefined} */
      let made;
      await assert.rejects(
        inFreshFolder((folder) => {
          made = folder;
          // a folder that is not empty, a link to a folder and a link to a file
          mkdirSync(path.join(folder, 'full'));
          writeFileSync(path.join(folder, 'full', 'screen.png'), WANT);
          symlinkSync(outside, path.join(folder, 'away'));
          symlinkSync(path.join(outside, 'kept.txt'), path.join(folder, 'kept-link.txt'));
          throw new Error('the test failed');
        }),
        /^Error: the test failed$/,
      );
      assert.ok(made !== undefined && !existsSync(made), 'the folder is gone');
      assert.deepEqual(namesIn(outside), ['in.png', 'kept.txt']);
      assert.deepEqual(bytesOf(outside, 'kept.txt'), OLD);
    }));
});

describe('the replace of cli/files.mjs, when the name of its part file is taken', () => {
  // the replace names its part file with the id of its process; run here, that is this process, so the test can take
  // the name first
  test('a file, a folder or a symbolic link at that name: EEXIST naming it, and both names left as they were', () =>
    inFreshFolder(async (folder) => {
      const out = path.join(folder, 'out.png');
      const part = partName(out, process.pid);
      assert.equal(part, `${out}.${process.pid}.part`);
      writeFileSync(out, OLD);
      writeFileSync(path.join(folder, 'other.txt'), OLD);
      const takers = [
        () => writeFileSync(part, INPUT),
        () => mkdirSync(part),
        () => symlinkSync('other.txt', part),
        () => symlinkSync('gone.txt', part),
      ];
      for (const take of takers) {
        take();
        const before = lstatSync(part);
        await assert.rejects(replace(out, WANT), (/** @type {any} */ error) => error.code === 'EEXIST' && error.path === part);
        const after = lstatSync(part);
        assert.deepEqual([after.ino, after.mode, after.size], [before.ino, before.mode, before.size]);
        assert.deepEqual(bytesOf(folder, 'out.png'), OLD);
        assert.deepEqual(bytesOf(folder, 'other.txt'), OLD);
        if (after.isDirectory()) rmdirSync(part);
        else unlinkSync(part);
      }
      // with the name free again, the replace takes it, renames it over the file and leaves no part file
      await replace(out, WANT);
      assert.deepEqual(bytesOf(folder, 'out.png'), WANT);
      assert.deepEqual(namesIn(folder), ['in.png', 'other.txt', 'out.png']);
    }));

  test('a part file name too long for the folder: ENAMETOOLONG naming it, the file left as it was', { skip: process.platform === 'win32' && 'another error for a long name' }, () =>
    inFreshFolder(async (folder) => {
      // 251 bytes fit the 255 of a name on common file systems; with ".<pid>.part" the part file's name does not
      const out = path.join(folder, `${'a'.repeat(247)}.png`);
      writeFileSync(out, OLD);
      await assert.rejects(replace(out, WANT), (/** @type {any} */ error) => error.code === 'ENAMETOOLONG' && error.path === partName(out, process.pid));
      assert.deepEqual(new Uint8Array(readFileSync(out)), OLD);
      assert.deepEqual(namesIn(folder), [path.basename(out), 'in.png'].sort());
    }));
});

describe('the replace of cli/files.mjs, before its rename', () => {
  test('the part file is synced, holding all of the new bytes, while the file still holds the old ones', (t) =>
    inFreshFolder(async (folder) => {
      const out = path.join(folder, 'out.png');
      writeFileSync(out, OLD);
      // the methods of the handles node:fs/promises opens, found from one of them; sync is watched there and still
      // runs
      const probe = await open(path.join(folder, 'in.png'), 'r');
      const handles = Object.getPrototypeOf(probe);
      await probe.close();
      /** @type {{ part: Uint8Array, out: Uint8Array }[]} */
      const seen = [];
      const sync = handles.sync;
      t.mock.method(handles, 'sync', async function () {
        seen.push({ part: bytesOf(folder, path.basename(partName(out, process.pid))), out: bytesOf(folder, 'out.png') });
        return sync.call(this);
      });
      await replace(out, WANT);
      assert.deepEqual(seen, [{ part: WANT, out: OLD }]);
      assert.deepEqual(bytesOf(folder, 'out.png'), WANT);
      assert.deepEqual(namesIn(folder), ['in.png', 'out.png']);
    }));
});

describe('what is at a path, as cli/files.mjs tells it', () => {
  test('a folder, a symbolic link to a folder: folder; a file, a link to a file, a link whose target is gone: file', () =>
    inFreshFolder(async (folder) => {
      const at = (/** @type {string} */ name) => path.join(folder, name);
      mkdirSync(at('real'));
      symlinkSync('real', at('linked'));
      symlinkSync('linked', at('linked-twice'));
      symlinkSync('in.png', at('to-file'));
      symlinkSync('gone', at('broken'));
      const found = [];
      for (const name of ['real', 'linked', 'linked-twice', 'in.png', 'to-file', 'broken', 'missing']) found.push([name, await entry(at(name))]);
      assert.deepEqual(found, [
        ['real', 'folder'],
        ['linked', 'folder'],
        ['linked-twice', 'folder'],
        ['in.png', 'file'],
        ['to-file', 'file'],
        ['broken', 'file'],
        ['missing', 'none'],
      ]);
    }));
});

describe('the executable', () => {
  /** Runs bin.mjs in `cwd`; stdout as bytes, stderr as text. @param {string[]} argv @param {string} cwd */
  function command(argv, cwd) {
    const result = spawnSync(process.execPath, [BIN, ...argv], { cwd, timeout: 60_000 });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr.toString('utf8') };
  }

  test('the device data found from the executable, a PNG written, refused, overwritten, sent to stdout', () =>
    inFreshFolder((folder) => {
      const version = command(['--version'], folder);
      assert.deepEqual([version.status, version.stdout.toString('utf8'), version.stderr], [0, '1.1.0\n', '']);

      const list = command(['--list'], folder);
      assert.equal(list.status, 0);
      assert.equal(list.stdout.toString('utf8').split('\n').length - 1, DATA.models.length);

      const made = command(['in.png', ...SMALL], folder);
      assert.deepEqual([made.status, made.stdout.length, made.stderr], [0, 0, `Wrote "${OUT}", 200 x 267 pixels.\n`]);
      assert.deepEqual(bytesOf(folder, OUT), WANT);

      const again = command(['in.png', ...SMALL], folder);
      assert.deepEqual([again.status, again.stderr], [1, `"${OUT}" already exists; --force overwrites it.\n`]);
      writeFileSync(path.join(folder, OUT), OLD);
      const forced = command(['in.png', ...SMALL, '--force'], folder);
      assert.deepEqual([forced.status, forced.stderr], [0, `Wrote "${OUT}", 200 x 267 pixels.\n`]);
      assert.deepEqual(bytesOf(folder, OUT), WANT);
      // the PNG went to a part file of its own first and was renamed: nothing is left of it
      assert.deepEqual(namesIn(folder), ['in.png', OUT]);

      const piped = command(['in.png', ...SMALL, '-o', '-'], folder);
      assert.equal(piped.status, 0);
      assert.deepEqual(new Uint8Array(piped.stdout), WANT);

      const wrong = command(['in.png'], folder);
      assert.deepEqual([wrong.status, wrong.stdout.length, wrong.stderr], [2, 0, 'Give the screen with --device <id|words> or --size <W>x<H>.\n']);
    }));

  test('a folder as the output, with or without --force, is refused before the picture is read; as the picture too', () =>
    inFreshFolder((folder) => {
      mkdirSync(path.join(folder, 'out'));
      const sentence = '"out" is a folder; --out takes a file.\n';
      for (const force of [[], ['--force']]) {
        const result = command(['in.png', ...SMALL, '-o', 'out', ...force], folder);
        assert.deepEqual([result.status, result.stderr], [1, sentence], force.join(' '));
      }
      // a picture that is not there is not what the refusal names: the output is asked about first
      const missing = command(['nope.png', ...SMALL, '-o', 'out', '--force'], folder);
      assert.deepEqual([missing.status, missing.stderr], [1, sentence]);
      assert.deepEqual(namesIn(path.join(folder, 'out')), []);
      assert.deepEqual(namesIn(folder), ['in.png', 'out']);

      const asPicture = command(['out', ...SMALL], folder);
      assert.deepEqual([asPicture.status, asPicture.stderr], [1, '"out" is a folder, not a picture.\n']);
    }));

  test('a name that ends with a slash, for a folder that is there or not or for a file, with or without --force: an error in the arguments, before the picture is read', () =>
    inFreshFolder((folder) => {
      mkdirSync(path.join(folder, 'out'));
      writeFileSync(path.join(folder, 'notes.txt'), OLD);
      for (const out of ['newdir/', 'notes.txt/', 'out/']) {
        for (const force of [[], ['--force']]) {
          // a picture that is not there is not what the refusal names: nothing is read before it
          const result = command(['nope.png', ...SMALL, '-o', out, ...force], folder);
          const sentence = `"${out}" ends with a slash, so it names a folder; --out takes a file.\n`;
          assert.deepEqual([result.status, result.stdout.length, result.stderr], [2, 0, sentence], `${out} ${force.join(' ')}`);
        }
      }
      assert.deepEqual(namesIn(folder), ['in.png', 'notes.txt', 'out']);
      assert.deepEqual(namesIn(path.join(folder, 'out')), []);
      assert.deepEqual(bytesOf(folder, 'notes.txt'), OLD);
    }));

  test('a folder to put the output in that is not there, or is a file: refused before the picture is read', () =>
    inFreshFolder((folder) => {
      writeFileSync(path.join(folder, 'notes.txt'), OLD);
      for (const [out, sentence] of [
        ['missing/screen.png', '"missing/screen.png" cannot be written: there is no folder "missing".\n'],
        ['notes.txt/screen.png', '"notes.txt/screen.png" cannot be written: there is no folder "notes.txt".\n'],
      ]) {
        for (const force of [[], ['--force']]) {
          // a picture that is not there is not what the refusal names: the output is asked about first
          const result = command(['nope.png', ...SMALL, '-o', out, ...force], folder);
          assert.deepEqual([result.status, result.stderr], [1, sentence], `${out} ${force.join(' ')}`);
        }
      }
      assert.deepEqual(namesIn(folder), ['in.png', 'notes.txt']);
      assert.deepEqual(bytesOf(folder, 'notes.txt'), OLD);
    }));

  test('a folder reached through a symbolic link is a folder to write in', () =>
    inFreshFolder((folder) => {
      mkdirSync(path.join(folder, 'real'));
      symlinkSync('real', path.join(folder, 'linked'));
      const result = command(['in.png', ...SMALL, '-o', 'linked/screen.png'], folder);
      assert.deepEqual([result.status, result.stderr], [0, 'Wrote "linked/screen.png", 200 x 267 pixels.\n']);
      assert.deepEqual(bytesOf(path.join(folder, 'real'), 'screen.png'), WANT);
      assert.ok(lstatSync(path.join(folder, 'linked')).isSymbolicLink());
    }));

  test('a symbolic link to a folder as the output is a folder, with or without --force: refused before the picture is read, the link and the folder left as they were', () =>
    inFreshFolder((folder) => {
      mkdirSync(path.join(folder, 'real'));
      symlinkSync('real', path.join(folder, 'linked'));
      for (const force of [[], ['--force']]) {
        // a picture that is not there is not what the refusal names: nothing is read before it
        for (const input of ['in.png', 'nope.png']) {
          const result = command([input, ...SMALL, '-o', 'linked', ...force], folder);
          assert.deepEqual([result.status, result.stderr], [1, '"linked" is a folder; --out takes a file.\n'], `${input} ${force.join(' ')}`);
        }
      }
      assert.ok(lstatSync(path.join(folder, 'linked')).isSymbolicLink());
      assert.equal(readlinkSync(path.join(folder, 'linked')), 'real');
      assert.deepEqual(namesIn(path.join(folder, 'real')), []);
      assert.deepEqual(namesIn(folder), ['in.png', 'linked', 'real']);
    }));

  test('the picture itself as the output, under another name and with --force too: refused, the picture unchanged', () =>
    inFreshFolder((folder) => {
      for (const force of [[], ['--force']]) {
        const result = command(['in.png', ...SMALL, '-o', './in.png', ...force], folder);
        assert.deepEqual([result.status, result.stderr], [1, '"./in.png" is the picture itself; give another file with --out.\n'], force.join(' '));
      }
      assert.deepEqual(bytesOf(folder, 'in.png'), INPUT);
      assert.deepEqual(namesIn(folder), ['in.png']);
    }));

  test('a symbolic link to a file as the output, also one whose target is gone: refused without --force; replaced by the file with it', () =>
    inFreshFolder((folder) => {
      writeFileSync(path.join(folder, 'target.png'), OLD);
      symlinkSync('target.png', path.join(folder, 'link.png'));
      symlinkSync('gone.png', path.join(folder, 'broken.png'));
      const refused = command(['in.png', ...SMALL, '-o', 'broken.png'], folder);
      assert.deepEqual([refused.status, refused.stderr], [1, '"broken.png" already exists; --force overwrites it.\n']);
      const forced = command(['in.png', ...SMALL, '-o', 'link.png', '--force'], folder);
      assert.equal(forced.status, 0);
      assert.ok(lstatSync(path.join(folder, 'link.png')).isFile());
      assert.deepEqual(bytesOf(folder, 'link.png'), WANT);
      assert.deepEqual(bytesOf(folder, 'target.png'), OLD);
    }));

  test('a picture named out.png.part, replacing out.png with --force: the picture stays, out.png is the PNG', () =>
    inFreshFolder((folder) => {
      writeFileSync(path.join(folder, 'out.png.part'), INPUT);
      writeFileSync(path.join(folder, 'out.png'), OLD);
      const forced = command(['out.png.part', ...SMALL, '-o', 'out.png', '--force'], folder);
      assert.deepEqual([forced.status, forced.stderr], [0, 'Wrote "out.png", 200 x 267 pixels.\n']);
      assert.deepEqual(bytesOf(folder, 'out.png'), WANT);
      assert.deepEqual(bytesOf(folder, 'out.png.part'), INPUT);
      // no part file of the run is left
      assert.deepEqual(namesIn(folder), ['in.png', 'out.png', 'out.png.part']);
    }));

  test('a symbolic link at out.png.part, replacing out.png with --force: the link and its target stay as they were', () =>
    inFreshFolder((folder) => {
      writeFileSync(path.join(folder, 'other.txt'), OLD);
      writeFileSync(path.join(folder, 'out.png'), OLD);
      symlinkSync('other.txt', path.join(folder, 'out.png.part'));
      const forced = command(['in.png', ...SMALL, '-o', 'out.png', '--force'], folder);
      assert.deepEqual([forced.status, forced.stderr], [0, 'Wrote "out.png", 200 x 267 pixels.\n']);
      assert.deepEqual(bytesOf(folder, 'out.png'), WANT);
      assert.equal(readlinkSync(path.join(folder, 'out.png.part')), 'other.txt');
      assert.deepEqual(bytesOf(folder, 'other.txt'), OLD);
      assert.deepEqual(namesIn(folder), ['in.png', 'other.txt', 'out.png', 'out.png.part']);
    }));

  test('replacing a file whose name leaves no room for ".<pid>.part": that name in the sentence, the file unchanged', { skip: process.platform === 'win32' && 'another error for a long name' }, () =>
    inFreshFolder((folder) => {
      // 251 bytes fit the 255 of a name on common file systems; with ".<pid>.part" the part file's name does not
      const out = `${'a'.repeat(247)}.png`;
      writeFileSync(path.join(folder, out), OLD);
      const result = spawnSync(process.execPath, [BIN, 'in.png', ...SMALL, '-o', out, '--force'], { cwd: folder, timeout: 60_000 });
      const part = partName(out, /** @type {number} */ (result.pid));
      const sentence = `The name ${quote(part)} is too long: the PNG is written there before it replaces ${quote(out)}.\n`;
      assert.deepEqual([result.status, result.stderr.toString('utf8')], [1, sentence]);
      assert.deepEqual(bytesOf(folder, out), OLD);
      assert.deepEqual(namesIn(folder), [out, 'in.png'].sort());
    }));

  // The shell limits the size of the files the command writes to one block, so writing the PNG fails with EFBIG
  // after part of it is written (Node ignores the signal SIGXFSZ).
  test('a write that fails leaves what was there: with --force the old file and no part file, without it no file', { skip: process.platform === 'win32' && 'no /bin/sh' }, () =>
    inFreshFolder((folder) => {
      /** @param {string[]} argv */
      const limited = (argv) => {
        const result = spawnSync('/bin/sh', ['-c', 'ulimit -f 1 && exec "$0" "$@"', process.execPath, BIN, ...argv], { cwd: folder, timeout: 60_000 });
        return [result.status, result.stderr.toString('utf8')];
      };
      writeFileSync(path.join(folder, 'old.png'), OLD);
      assert.deepEqual(limited(['in.png', ...SMALL, '-o', 'old.png', '--force']), [1, '"old.png" cannot be written (EFBIG).\n']);
      assert.deepEqual(limited(['in.png', ...SMALL, '-o', 'new.png']), [1, '"new.png" cannot be written (EFBIG).\n']);
      assert.deepEqual(bytesOf(folder, 'old.png'), OLD);
      assert.deepEqual(namesIn(folder), ['in.png', 'old.png']);
    }));

  test('a file without an end is read only up to the limit and refused as too large', { skip: process.platform === 'win32' && 'no /dev/zero' }, () =>
    inFreshFolder((folder) => {
      const result = command(['/dev/zero', ...SMALL], folder);
      assert.deepEqual([result.status, result.stderr], [1, `${REFUSALS['too-large']}\n`]);
    }));

  /**
   * Starts bin.mjs in `folder` with a pipe as its stdout or stderr whose reading end is closed before the command
   * runs. /bin/sh waits for a line on its stdin and then becomes the command (exec); the line is sent only after this
   * process has closed its end of the pipe, the only reading end there is, and seen it closed (the event 'close'). So
   * the command's first write to that pipe fails with EPIPE, whatever the timing.
   * @param {string[]} argv
   * @param {string} folder
   * @param {'stdout' | 'stderr'} gone the stream whose reader has gone
   * @returns {Promise<{ status: number | null, stderr: string }>} the exit code, and stderr when it is not the one gone
   */
  async function withReaderGone(argv, folder, gone) {
    // with stderr gone, stdout is not a pipe at all, since nothing would read it
    const stdio = /** @type {const} */ (['pipe', gone === 'stdout' ? 'pipe' : 'ignore', 'pipe']);
    const child = spawn('/bin/sh', ['-c', 'read go && exec "$0" "$@"', process.execPath, BIN, ...argv], { cwd: folder, stdio, timeout: 60_000 });
    const pipe = /** @type {import('node:stream').Readable} */ (child[gone]);
    const closed = once(pipe, 'close');
    pipe.destroy();
    await closed;
    let stderr = '';
    if (gone === 'stdout') {
      child.stderr.on('data', (text) => {
        stderr += text;
      });
    }
    child.stdin.end('go\n');
    const [status] = await once(child, 'close');
    return { status, stderr };
  }

  test('a reader of stdout that has gone (… | head) before the command writes: one sentence and exit 1, no stack trace', { skip: process.platform === 'win32' && 'no /bin/sh' }, () =>
    inFreshFolder(async (folder) => {
      for (const argv of [['in.png', ...SMALL, '-o', '-'], ['--version']]) {
        const { status, stderr } = await withReaderGone(argv, folder, 'stdout');
        assert.deepEqual([status, stderr], [1, 'Cannot write to standard output (EPIPE).\n'], argv.join(' '));
      }
    }));

  test('a reader of stderr that has gone before the command writes changes no exit code: 0 for a PNG written, 2 for a mistake', { skip: process.platform === 'win32' && 'no /bin/sh' }, () =>
    inFreshFolder(async (folder) => {
      assert.equal((await withReaderGone(['in.png', ...SMALL], folder, 'stderr')).status, 0);
      assert.deepEqual(bytesOf(folder, OUT), WANT);
      assert.equal((await withReaderGone(['in.png'], folder, 'stderr')).status, 2);
    }));
});
