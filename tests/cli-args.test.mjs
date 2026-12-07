// The arguments of the command ereader-sleep-screen (cli/args.mjs), against the committed device data: every option
// and its default (the page's), every mistake as a plan of kind 'usage' with one sentence, --list in text and JSON,
// --help and --version. Pure: nothing is read or written. Run: npm test, which runs the files one after the
// other.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMAND, DEFAULT_TONE, HELP_WIDTH, OPTIONS, VERSION, listJson, listText, plan, quote, usageText } from '../cli/args.mjs';
import { SIDE } from '../src/devices.mjs';
import { MAX_MATCHES } from '../src/find.mjs';
import { LIMITS, REFUSALS, TONES, TONE_IDS, ZOOM, fileName, newView } from '../src/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(readFileSync(path.join(HERE, '..', 'data', 'devices.json'), 'utf8'));

/** The plan for these arguments, by the rules of POSIX paths. @param {string[]} argv */
const planOf = (...argv) => plan(argv, DATA, 'posix');

/**
 * The sentence of the mistake these arguments make by the given rules of paths; fails when they make none, or when
 * the sentence is not one line ending with a full stop.
 * @param {import('../cli/args.mjs').Paths} paths
 * @param {string[]} argv
 */
function mistakeBy(paths, ...argv) {
  const result = plan(argv, DATA, paths);
  assert.equal(result.kind, 'usage', `${JSON.stringify(argv)} gave ${JSON.stringify(result)}`);
  assert.match(result.message, /^[^\n\r]+\.$/, result.message);
  return result.message;
}

/** The sentence of the mistake these arguments make, by the rules of POSIX paths. @param {string[]} argv */
const mistake = (...argv) => mistakeBy('posix', ...argv);

/** The ids of the models of a maker, in the data's order. @param {string} maker */
const idsOf = (maker) => DATA.models.filter((model) => model.maker === maker).map((model) => model.id);

const LIBRA = { pixels: [1264, 1680], colour: true, name: 'Kobo Libra Colour' };

describe('making a PNG', () => {
  test("the defaults are the page's: Dithered on every screen, fill, zoom 1, centred, upright, the engine's file name", () => {
    assert.deepEqual(planOf('photo.jpg', '--device', 'kobo-libra-colour'), {
      kind: 'make',
      input: 'photo.jpg',
      device: LIBRA,
      tone: 'dither',
      view: newView(),
      out: 'marky-sleep-1264x1680.png',
      force: false,
    });
    assert.equal(DEFAULT_TONE, 'dither');
    // a grey screen starts with the same tone
    assert.equal(/** @type {any} */ (planOf('photo.jpg', '--device', 'kindle-paperwhite-2024')).tone, 'dither');
  });

  test('every option, in short and long form, before or after the picture', () => {
    const want = {
      kind: 'make',
      input: 'photo.jpg',
      device: LIBRA,
      tone: 'colour',
      view: { zoom: 2.5, cx: 0.25, cy: 0.75, fit: 'whole', turned: true },
      out: 'screen.png',
      force: true,
    };
    assert.deepEqual(planOf('photo.jpg', '-d', 'kobo-libra-colour', '-t', 'colour', '--fit', 'whole', '--zoom', '2.5', '--at', '0.25,0.75', '--turn', '-o', 'screen.png', '--force'), want);
    assert.deepEqual(planOf('--force', '--out=screen.png', '--turn', '--at=0.25,0.75', '--zoom=2.5', '--fit=whole', '--tone=colour', '--device=kobo-libra-colour', 'photo.jpg'), want);
    assert.deepEqual(planOf('photo.jpg', '-dkobo-libra-colour', '-tcolour', '-oscreen.png', '--fit', 'whole', '--zoom', '2.5', '--at', '0.25,0.75', '--turn', '--force'), want);
  });

  test('turned, the default file name has the landscape size', () => {
    assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', 'kobo-libra-colour', '--turn')).out, fileName([1680, 1264]));
  });

  test('--out - is standard output; the ends of the zoom and --at ranges are taken', () => {
    const result = /** @type {any} */ (planOf('photo.jpg', '-d', 'kobo-sage', '-o', '-', '--zoom', String(ZOOM.max), '--at', '0,1'));
    assert.equal(result.out, '-');
    assert.deepEqual(result.view, { ...newView(), zoom: ZOOM.max, cx: 0, cy: 1 });
    const other = /** @type {any} */ (planOf('photo.jpg', '-d', 'kobo-sage', '--zoom', String(ZOOM.min), '--at', '1,0'));
    assert.deepEqual(other.view, { ...newView(), zoom: ZOOM.min, cx: 1, cy: 0 });
  });

  test('-- ends the options: a picture whose name starts with a dash comes after it', () => {
    assert.equal(/** @type {any} */ (planOf('-d', 'kobo-sage', '--', '-photo.jpg')).input, '-photo.jpg');
  });

  test('a value that starts with a dash: written with "=", joined to a short option, or a lone "-"', () => {
    for (const argv of [['--out=-screen.png'], ['-o-screen.png']]) {
      assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', 'kobo-sage', ...argv)).out, '-screen.png', argv[0]);
    }
    assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', 'kobo-sage', '-o', '-')).out, '-');
  });

  test('every tone of a colour screen, the grey tones of a grey one', () => {
    for (const tone of TONE_IDS) assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', 'kobo-libra-colour', '-t', tone)).tone, tone);
    for (const tone of ['dither', 'grey16', 'bw']) assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', 'kindle-paperwhite-2024', '-t', tone)).tone, tone);
  });

  test('--device takes words that name one model, whatever their case', () => {
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '-d', 'Kobo Libra Colour')).device, LIBRA);
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '-d', 'KOBO LIBRA COLOR')).device, LIBRA);
    assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', 'sage')).device.name, 'Kobo Sage');
  });

  test('an exact id comes first, then a name in full: BOOX Go 7, though its words match three models', () => {
    const go7 = { pixels: [1264, 1680], colour: false, name: 'BOOX Go 7' };
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '-d', 'boox-go-7')).device, go7);
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '-d', 'boox go 7')).device, go7);
    // words that name none of their matches in full stay a mistake
    assert.match(mistake('photo.jpg', '-d', 'boox go'), /^"boox go" matches \d+ models \(boox-go-10-3, .*\); give one of these ids\.$/);
  });

  test('every model is chosen by its id, by its name and by its maker and name', () => {
    for (const model of DATA.models) {
      const maker = DATA.makers.find((/** @type {any} */ m) => m.id === model.maker).name;
      for (const words of [model.id, model.name, `${maker} ${model.name}`, model.name.toUpperCase()]) {
        assert.equal(/** @type {any} */ (planOf('photo.jpg', '-d', words)).device?.name, model.name, words);
      }
    }
  });

  test('--size: a screen not in the list, grey unless --colour-screen, held upright, its ends of the range taken', () => {
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '--size', '1264x1680')).device, { pixels: [1264, 1680], colour: false });
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '--size', '1264x1680', '--colour-screen', '-t', 'colour')).device, { pixels: [1264, 1680], colour: true });
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '--size', `${SIDE.min}x${SIDE.max}`)).device.pixels, [SIDE.min, SIDE.max]);
    assert.deepEqual(/** @type {any} */ (planOf('photo.jpg', '--size', '1000x1000')).device.pixels, [1000, 1000]);
    assert.equal(/** @type {any} */ (planOf('photo.jpg', '--size', '300x400')).out, 'marky-sleep-300x400.png');
  });

  test('the size range of --size is the range of the device data', () => {
    for (const model of DATA.models) {
      assert.ok(model.pixels[0] >= SIDE.min && model.pixels[1] <= SIDE.max && model.pixels[0] <= model.pixels[1], model.id);
      assert.equal(/** @type {any} */ (planOf('photo.jpg', '--size', `${model.pixels[0]}x${model.pixels[1]}`)).kind, 'make', model.id);
    }
  });
});

describe('mistakes in the arguments: one sentence each, never an exception', () => {
  const sage = ['-d', 'kobo-sage'];

  test('an option the command does not have, a value missing or given where none is taken, a value like an option', () => {
    assert.equal(mistake('--bogus'), '"--bogus" is not an option of this command; --help lists them.');
    assert.equal(mistake('photo.jpg', '-x', ...sage), '"-x" is not an option of this command; --help lists them.');
    assert.equal(mistake('photo.jpg', '--Device', 'kobo-sage'), '"--Device" is not an option of this command; --help lists them.');
    assert.equal(mistake('photo.jpg', '--no-turn', ...sage), '"--no-turn" is not an option of this command; --help lists them.');
    assert.equal(mistake('photo.jpg', '--device'), '--device needs a value.');
    assert.equal(mistake('photo.jpg', ...sage, '-o'), '--out needs a value.');
    assert.equal(mistake('photo.jpg', ...sage, '--turn=yes'), '--turn takes no value.');
    // the hint names the long option joined with "=", the form that works also where a short option was typed
    assert.equal(mistake('photo.jpg', ...sage, '--zoom', '-3'), '--zoom needs a value, and "-3" looks like an option; if it is the value, write "--zoom=-3".');
    assert.equal(mistake('photo.jpg', '--device', '--turn'), '--device needs a value, and "--turn" looks like an option; if it is the value, write "--device=--turn".');
    assert.equal(mistake('photo.jpg', ...sage, '-o', '-foo.png'), '--out needs a value, and "-foo.png" looks like an option; if it is the value, write "--out=-foo.png".');
    assert.equal(mistake('photo.jpg', ...sage, '-o', '-a\nb'), '--out needs a value, and "-a\\nb" looks like an option; if it is the value, write "--out=-a\\nb".');
    // a value written with "=" may start with a dash: it is then read as the value, and here it is no size
    assert.equal(mistake('photo.jpg', '--size=-1x2'), '--size takes the screen\'s pixels as <W>x<H>, such as 1264x1680, not "-1x2".');
  });

  test('a short option outside the Basic Multilingual Plane is named whole, not as half of a pair', () => {
    assert.equal(mistake('photo.jpg', '-\u{1F600}', ...sage), `${quote('-\u{1F600}')} is not an option of this command; --help lists them.`);
  });

  test('an option given more than once, in any form', () => {
    assert.equal(mistake('photo.jpg', ...sage, '--tone', 'bw', '--tone', 'dither'), 'The option --tone is given more than once.');
    assert.equal(mistake('photo.jpg', ...sage, '--tone', 'bw', '--tone', 'dither', '-t', 'grey16'), 'The option --tone is given more than once.');
    assert.equal(mistake('photo.jpg', '-d', 'kobo-sage', '--device', 'kobo-sage'), 'The option --device is given more than once.');
    assert.equal(mistake('photo.jpg', ...sage, '--force', '--force'), 'The option --force is given more than once.');
  });

  test('no picture, an empty one, standard input, two pictures', () => {
    const give = `Give a picture, as in: ${COMMAND} photo.jpg --device kobo-libra-colour.`;
    assert.equal(mistake(...sage), give);
    assert.equal(mistake('', ...sage), give);
    assert.equal(mistake('-', ...sage), 'The picture is read from a file, not from standard input; give a file.');
    assert.equal(mistake('a.jpg', 'b.jpg', '--size', '300x400'), 'The command takes one picture, but 2 are given ("a.jpg", "b.jpg").');
  });

  test('two pictures: the hint about quotes only when --device is one word that is not an id', () => {
    // one word that is no id: the other words may be the rest of the model's name, split off by the shell
    assert.equal(mistake('photo.jpg', '-d', 'kobo', 'libra'), 'The command takes one picture, but 2 are given ("photo.jpg", "libra"); the words of --device go in quotes.');
    assert.equal(mistake('a.jpg', 'b.jpg', '--device', 'remarkable', '2'), 'The command takes one picture, but 3 are given ("a.jpg", "b.jpg", "2"); the words of --device go in quotes.');
    // words with a space between them were quoted already
    assert.equal(mistake('a.jpg', 'b.jpg', '--device', 'reMarkable 2'), 'The command takes one picture, but 2 are given ("a.jpg", "b.jpg").');
    assert.equal(mistake('a.jpg', 'b.jpg', '--device=kobo\tsage'), 'The command takes one picture, but 2 are given ("a.jpg", "b.jpg").');
    // after a model's id the other words are not part of its name
    assert.equal(mistake('a.jpg', 'b.jpg', '-d', 'kobo-sage'), 'The command takes one picture, but 2 are given ("a.jpg", "b.jpg").');
    assert.equal(mistake('photo.jpg', '-d', 'kobo-sage', '--', 'extra'), 'The command takes one picture, but 2 are given ("photo.jpg", "extra").');
    // no word at all
    assert.equal(mistake('a.jpg', 'b.jpg', '-d', ''), 'The command takes one picture, but 2 are given ("a.jpg", "b.jpg").');
  });

  test('the screen: neither --device nor --size, both, --colour-screen without --size', () => {
    assert.equal(mistake('photo.jpg'), 'Give the screen with --device <id|words> or --size <W>x<H>.');
    assert.equal(mistake('photo.jpg', ...sage, '--size', '300x400'), 'Give --device or --size, not both.');
    const colour = '--colour-screen goes with --size; a model in the list already says whether its screen shows colour.';
    assert.equal(mistake('photo.jpg', ...sage, '--colour-screen'), colour);
    assert.equal(mistake('photo.jpg', '--colour-screen'), colour);
  });

  test('--device: words with no match, words that name nothing, words with several matches', () => {
    assert.equal(mistake('photo.jpg', '-d', 'nokia'), 'No model matches "nokia"; --list without words shows every model.');
    assert.equal(mistake('photo.jpg', '-d', 'the e-reader'), '"the e-reader" names no maker or model; --list without words shows every model.');
    assert.equal(mistake('photo.jpg', '-d', ''), '"" names no maker or model; --list without words shows every model.');
    assert.equal(mistake('photo.jpg', '-d', 'tolino shine'), '"tolino shine" matches 2 models (tolino-shine-color, tolino-shine-5); give one of these ids.');
    // every candidate is named, also beyond MAX_MATCHES, the most models one answer of src/find.mjs lists
    const boox = idsOf('boox');
    assert.ok(boox.length > MAX_MATCHES);
    assert.equal(mistake('photo.jpg', '-d', 'boox'), `"boox" matches ${boox.length} models (${boox.join(', ')}); give one of these ids.`);
  });

  test('--size: not W x H, outside the range, not upright', () => {
    const form = (/** @type {string} */ value) => `--size takes the screen's pixels as <W>x<H>, such as 1264x1680, not ${quote(value)}.`;
    for (const value of ['1264', '1264x', 'x1680', '1264X1680', '1264 x 1680', '12.5x300', ' 300x400', '', '300x400x500']) {
      assert.equal(mistake('photo.jpg', '--size', value), form(value), value);
    }
    assert.equal(mistake('photo.jpg', '--size=-300x400'), form('-300x400'));
    for (const value of ['199x300', '300x4001', '0x0', '99999999999999999999x300']) {
      assert.equal(mistake('photo.jpg', '--size', value), `--size takes ${SIDE.min} to ${SIDE.max} pixels on each side, not ${quote(value)}.`, value);
    }
    assert.equal(mistake('photo.jpg', '--size', '1680x1264'), '--size takes the screen in portrait, its width not larger than its height; 1264x1680 with --turn is landscape.');
  });

  test("--tone: not one of the engine's tones; colour on a screen without colour, in the engine's rule", () => {
    assert.equal(mistake('photo.jpg', ...sage, '-t', 'sepia'), 'The tone "sepia" is not one of dither, grey16, bw, colour.');
    assert.equal(mistake('photo.jpg', ...sage, '-t', 'Dither'), 'The tone "Dither" is not one of dither, grey16, bw, colour.');
    assert.equal(mistake('photo.jpg', '-d', 'kindle-paperwhite-2024', '-t', 'colour'), 'The tone colour needs a colour screen, and the Kindle Paperwhite (2024) is not listed with one.');
    assert.equal(mistake('photo.jpg', '--size', '300x400', '-t', 'colour'), 'The tone colour needs a colour screen; add --colour-screen if this one shows colour.');
  });

  test('--fit, --zoom, --at and --out out of their ranges or forms', () => {
    assert.equal(mistake('photo.jpg', ...sage, '--fit', 'cover'), '--fit takes fill or whole, not "cover".');
    for (const value of ['0.5', '6.5', '7', 'abc', '', '1e0', '0x2', ' 2', '2.', 'Infinity']) {
      assert.equal(mistake('photo.jpg', ...sage, '--zoom', value), `--zoom takes a number from ${ZOOM.min} to ${ZOOM.max}, not ${quote(value)}.`, value);
    }
    for (const value of ['0.5', '0.5,0.5,0.5', '1.5,0.5', '0.5,1.01', 'a,b', '', ',', '.5,.5', '0.5, 0.5']) {
      assert.equal(mistake('photo.jpg', ...sage, '--at', value), `--at takes two fractions from 0 to 1 as x,y, such as 0.5,0.5, not ${quote(value)}.`, value);
    }
    assert.equal(mistake('photo.jpg', ...sage, '--at=-0.1,0.5'), '--at takes two fractions from 0 to 1 as x,y, such as 0.5,0.5, not "-0.1,0.5".');
    assert.equal(mistake('photo.jpg', ...sage, '--out', ''), '--out needs a file name, or - for standard output.');
  });

  test('--out that ends with a slash names a folder, there or not; with the rules of Windows a backslash too', () => {
    for (const out of ['newdir/', 'file.txt/', 'out/screen.png/', '/', '-/', './']) {
      for (const paths of /** @type {const} */ (['posix', 'windows'])) {
        assert.equal(mistakeBy(paths, 'photo.jpg', ...sage, `--out=${out}`), `${quote(out)} ends with a slash, so it names a folder; --out takes a file.`, `${out} ${paths}`);
      }
    }
    assert.equal(mistakeBy('windows', 'photo.jpg', ...sage, '--out=newdir\\'), '"newdir\\\\" ends with a backslash, so it names a folder; --out takes a file.');
    assert.equal(mistakeBy('windows', 'photo.jpg', ...sage, '-o', 'C:\\out\\'), '"C:\\\\out\\\\" ends with a backslash, so it names a folder; --out takes a file.');
    // elsewhere a backslash is a character of a name; - alone stays standard output, and a slash inside a name is a
    // folder to write in
    for (const out of ['newdir\\', '-', 'out/screen.png', 'a\\b']) {
      assert.equal(/** @type {any} */ (plan(['photo.jpg', ...sage, '-o', out], DATA, 'posix')).out, out, out);
    }
    for (const out of ['-', 'out/screen.png', 'out\\screen.png']) {
      assert.equal(/** @type {any} */ (plan(['photo.jpg', ...sage, '-o', out], DATA, 'windows')).out, out, out);
    }
    // the rules are posix when none are given
    assert.equal(/** @type {any} */ (plan(['photo.jpg', ...sage, '-o', 'newdir\\'], DATA)).out, 'newdir\\');
  });

  test('--json without --list; --list with an option of making a PNG', () => {
    assert.equal(mistake('--json'), '--json goes with --list.');
    assert.equal(mistake('photo.jpg', ...sage, '--json'), '--json goes with --list.');
    assert.equal(mistake('--list', ...sage), '--list takes words and --json, not --device.');
    assert.equal(mistake('--list', '--force'), '--list takes words and --json, not --force.');
    assert.equal(mistake('--list', '--colour-screen'), '--list takes words and --json, not --colour-screen.');
  });

  test('a value that holds a line break is quoted on one line', () => {
    const message = mistake('photo.jpg', ...sage, '--tone', 'bw\nsepia');
    assert.equal(message, 'The tone "bw\\nsepia" is not one of dither, grey16, bw, colour.');
  });

});

describe('--list', () => {
  const rowOf = (/** @type {any} */ model) => ({
    id: model.id,
    maker: DATA.makers.find((/** @type {any} */ maker) => maker.id === model.maker).name,
    model: model.name,
    width: model.pixels[0],
    height: model.pixels[1],
    colour: model.colour,
  });

  test("without words: every model in the data's order, as rows of id, maker, model, pixels and colour", () => {
    assert.deepEqual(planOf('--list'), { kind: 'list', models: DATA.models.map(rowOf), json: false });
    assert.deepEqual(planOf('--list', '--json'), { kind: 'list', models: DATA.models.map(rowOf), json: true });
  });

  test('with words: every model they match, also beyond MAX_MATCHES, in the order of the data', () => {
    assert.deepEqual(/** @type {any} */ (planOf('--list', 'kobo')).models.map((/** @type {any} */ row) => row.id), idsOf('kobo'));
    assert.deepEqual(/** @type {any} */ (planOf('--list', 'Tolino', 'colour')).models.map((/** @type {any} */ row) => row.id), ['tolino-vision-color', 'tolino-shine-color']);
    assert.deepEqual(/** @type {any} */ (planOf('--list', 'boox')).models.map((/** @type {any} */ row) => row.id), idsOf('boox'));
    assert.deepEqual(/** @type {any} */ (planOf('--list', 'sage', '--json')).models, [rowOf(DATA.models.find((/** @type {any} */ model) => model.id === 'kobo-sage'))]);
  });

  test('words that match nothing, or name nothing, are an error in the arguments, as with --device', () => {
    assert.equal(mistake('--list', 'nokia'), 'No model matches "nokia"; --list without words shows every model.');
    assert.equal(mistake('--list', 'nokia', '--json'), 'No model matches "nokia"; --list without words shows every model.');
    assert.equal(mistake('--list', 'the'), '"the" names no maker or model; --list without words shows every model.');
  });

  test('the text: id, name, pixels held upright and colour, in columns two spaces apart, no space at a line end', () => {
    const rows = /** @type {any} */ (planOf('--list', 'tolino')).models;
    assert.equal(
      listText(rows),
      [
        'tolino-vision-color  tolino vision color            1264x1680  colour',
        'tolino-shine-color   tolino shine color             1072x1448  colour',
        'tolino-shine-5       tolino shine (5th generation)  1072x1448',
        '',
      ].join('\n'),
    );
    const all = listText(/** @type {any} */ (planOf('--list')).models).split('\n');
    assert.equal(all.pop(), '');
    assert.equal(all.length, DATA.models.length);
    for (const [k, line] of all.entries()) {
      assert.ok(line.startsWith(`${DATA.models[k].id} `), line);
      assert.equal(line, line.trimEnd());
      assert.equal(line.endsWith('  colour'), DATA.models[k].colour, line);
    }
    assert.equal(listText([]), '');
  });

  test('the JSON: the rows, one array, a line end after it', () => {
    const rows = /** @type {any} */ (planOf('--list', 'kobo')).models;
    const text = listJson(rows);
    assert.ok(text.endsWith(']\n'));
    assert.deepEqual(JSON.parse(text), rows);
  });
});

describe('--help and --version', () => {
  test('--help comes first, even with other options; --version next', () => {
    assert.deepEqual(planOf('--help'), { kind: 'help' });
    assert.deepEqual(planOf('photo.jpg', '-d', 'nokia', '--zoom', '9', '--help'), { kind: 'help' });
    assert.deepEqual(planOf('--version', '--help'), { kind: 'help' });
    assert.deepEqual(planOf('--version'), { kind: 'version' });
    assert.deepEqual(planOf('--version', '--list'), { kind: 'version' });
    assert.equal(VERSION, '1.0.0');
  });

  test('an argument that cannot be read at all is a mistake, also with --help', () => {
    assert.equal(mistake('--help', '--bogus'), '"--bogus" is not an option of this command; --help lists them.');
  });

  test("the usage text names every option, every tone and the engine's ranges, in lines of plain text", () => {
    const text = usageText();
    assert.ok(text.startsWith('Usage:\n'));
    assert.ok(text.endsWith('\n'));
    assert.equal(HELP_WIDTH, 80);
    // a sentence that is wrapped goes on in a line that starts with spaces: read as one line again
    const flat = text.replace(/\n +/g, ' ').replace(/([a-z,.])\n(?=[a-zA-Z])/g, '$1 ');
    for (const [name, option] of Object.entries(OPTIONS)) {
      assert.ok(flat.includes(`--${name}`), name);
      if ('short' in option) assert.ok(flat.includes(`-${option.short}, --${name}`), name);
    }
    for (const tone of TONES) assert.ok(flat.includes(`${tone.id}`) && flat.includes(`${tone.name}: ${tone.words}`), tone.id);
    assert.ok(flat.includes(`${ZOOM.min} to ${ZOOM.max}`));
    assert.ok(flat.includes(`${SIDE.min} to ${SIDE.max}`));
    assert.ok(flat.includes(`default ${DEFAULT_TONE}`));
    // the longest side written as the page's refusal writes it, 12,000
    const longest = `${LIMITS.maxSide.toLocaleString('en-US')} pixels`;
    assert.ok(flat.includes(`${LIMITS.maxBytes / (1024 * 1024)} MB`) && flat.includes(longest) && REFUSALS['too-long'].includes(longest));
    assert.ok(flat.includes('0 to 1') && flat.includes('0,0 is the top left corner and 1,1 the bottom right'), '--at');
    assert.ok(flat.includes(fileName([1264, 1680]).replace('1264x1680', '<W>x<H>')), "the engine's file name");
    assert.ok(flat.includes('--turn swaps W and H'), 'the default name follows --turn');
    // the usage lines write --device as the options do
    assert.ok(text.includes(`\n  ${COMMAND} <picture> --device <id|words> [options]\n`) && text.includes('\n  -d, --device <id|words>  '), '--device <id|words>');
    assert.ok(!text.includes('<id or words>'), '--device <id|words> everywhere');
    assert.ok(flat.includes('It is an error in the arguments when the words match no model, or several where one is needed. Every error is one sentence on stderr.'), 'the errors');
    assert.ok(text.endsWith('\nExit codes: 0 done, 1 the work failed, 2 an error in the arguments.\n'), 'the exit codes');
    for (const line of text.split('\n')) {
      assert.ok(line.length <= HELP_WIDTH, line);
      assert.equal(line, line.trimEnd(), line);
      assert.ok(!line.includes('\t'), line);
    }
  });
});

describe('pure', () => {
  test('the same arguments give the same plan; neither the arguments nor the data change', () => {
    const argv = ['photo.jpg', '-d', 'kobo sage', '--zoom', '2', '--turn'];
    const before = { argv: structuredClone(argv), data: structuredClone(DATA) };
    const first = plan(argv, DATA);
    assert.deepEqual(plan(argv, DATA), first);
    assert.deepEqual({ argv, data: DATA }, before);
    // the plan's screen is a copy: changing it leaves the data as it was
    /** @type {any} */ (first).device.pixels[0] = 1;
    assert.deepEqual(DATA, before.data);
  });
});
