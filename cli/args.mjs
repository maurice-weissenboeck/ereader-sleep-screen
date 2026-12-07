// The arguments of the command ereader-sleep-screen, read into a plan that main.mjs carries out. Pure: the argument
// list, the device data and the rules of the machine's paths (PATHS) in, one tagged plan out. A mistake in the
// arguments is a plan of kind 'usage' with one sentence that says what is wrong, never an exception, and nothing is
// guessed: words that match several models, an option given more than once or a value out of its range are mistakes.
// The usage text and the lines of --list are made here too, from the engine's own constants, so they cannot drift
// from what the engine does.
//
// The defaults are the page's: the tone Dithered (the page starts with it and never chooses Colour by itself), the
// whole screen filled, zoom 1, the picture centred, the device upright (newView), the engine's file name.

import { parseArgs } from 'node:util';

import { SIDE } from '../src/devices.mjs';
import { matchingModels, namedInFull } from '../src/find.mjs';
import { ZOOM, fileName, newView, screenOf } from '../src/geometry.mjs';
import { LIMITS, TONES, TONE_IDS, isTone } from '../src/limits.mjs';

/** The command's version; package.json says the same. */
export const VERSION = '1.0.0';

/** The command's name, as the usage text says it. */
export const COMMAND = 'ereader-sleep-screen';

/** The tone when none is asked for: the page's first tone, on every screen. */
export const DEFAULT_TONE = 'dither';

/** The options, as node:util parseArgs reads them. */
export const OPTIONS = Object.freeze({
  device: Object.freeze({ type: 'string', short: 'd' }),
  size: Object.freeze({ type: 'string' }),
  'colour-screen': Object.freeze({ type: 'boolean' }),
  tone: Object.freeze({ type: 'string', short: 't' }),
  fit: Object.freeze({ type: 'string' }),
  zoom: Object.freeze({ type: 'string' }),
  at: Object.freeze({ type: 'string' }),
  turn: Object.freeze({ type: 'boolean' }),
  out: Object.freeze({ type: 'string', short: 'o' }),
  force: Object.freeze({ type: 'boolean' }),
  list: Object.freeze({ type: 'boolean' }),
  json: Object.freeze({ type: 'boolean' }),
  help: Object.freeze({ type: 'boolean' }),
  version: Object.freeze({ type: 'boolean' }),
});

/** The options that only making a PNG takes. */
const MAKE_OPTIONS = Object.freeze(['device', 'size', 'colour-screen', 'tone', 'fit', 'zoom', 'at', 'turn', 'out', 'force']);

/** A number as the options write it: digits, and a decimal point with digits after it. */
const DECIMAL = /^\d+(?:\.\d+)?$/;

/** A screen size as --size writes it: whole pixels, width x height. */
const PIXELS = /^(\d+)x(\d+)$/;

/**
 * The characters that end the name of a folder in a path, with the word a sentence uses for each, by the rules of
 * the machine's paths: a slash everywhere, and on Windows a backslash too, which elsewhere is a character of a name.
 * The one input of a plan that depends on the machine: bin.mjs chooses the rules by the platform, and the tests give
 * both.
 */
const PATHS = Object.freeze({
  posix: Object.freeze([Object.freeze(['/', 'slash'])]),
  windows: Object.freeze([Object.freeze(['/', 'slash']), Object.freeze(['\\', 'backslash'])]),
});

/** A word given with --device that may be only the first of the words meant: one word, no space in it. */
const ONE_WORD = /^\S+$/u;

/**
 * @typedef { { pixels: number[], colour: boolean, name?: string } } Screen the screen to make the PNG for; name: the
 *   model's, when it is one of the device data
 * @typedef { { id: string, maker: string, model: string, width: number, height: number, colour: boolean } } Row one
 *   model as --list gives it: its id, the maker's name, the model's name, the screen's pixels held upright, and
 *   whether the screen shows colour
 * @typedef { { kind: 'help' }
 *   | { kind: 'version' }
 *   | { kind: 'list', models: Row[], json: boolean }
 *   | { kind: 'make', input: string, device: Screen, tone: import('../src/limits.mjs').Tone, view: import('../src/geometry.mjs').View, out: string, force: boolean }
 *   | { kind: 'usage', message: string } } Plan
 * @typedef { { makers: { id: string, name: string }[], models: { id: string, maker: string, name: string, pixels: number[], colour: boolean }[] } } Data
 *   the device data (devices.json)
 * @typedef {keyof typeof PATHS} Paths the rules of the machine's paths: 'windows' on Windows, else 'posix'
 */

/** A text the person typed, in quotes, as one line whatever it holds. @param {string} text */
export const quote = (text) => JSON.stringify(text);

/** @param {string} message one sentence @returns { { kind: 'usage', message: string } } */
const usage = (message) => ({ kind: 'usage', message });

/**
 * What the arguments ask for.
 * @param {string[]} argv the arguments after the command's name
 * @param {Data} data
 * @param {Paths} [paths] the rules of the machine's paths; 'posix' when not given (main.mjs gives the machine's)
 * @returns {Plan}
 */
export function plan(argv, data, paths = 'posix') {
  const read = readArguments(argv);
  if (read.kind === 'usage') return read;
  const { values, positionals } = read;
  if (values.help) return { kind: 'help' };
  if (values.version) return { kind: 'version' };
  if (values.list) return planList(values, positionals, data);
  if (values.json) return usage('--json goes with --list.');
  return planMake(values, positionals, data, paths);
}

/**
 * The options and the other arguments, read strictly. parseArgs' own message for a mistake spans several lines and
 * its wording belongs to the Node version, so the mistake is said here in one sentence (refusal).
 * @param {string[]} argv
 * @returns { { kind: 'read', values: Record<string, string | boolean | undefined>, positionals: string[] } | { kind: 'usage', message: string } }
 */
function readArguments(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: true, tokens: true });
  } catch (error) {
    if (!isParseError(error)) throw error;
    return usage(refusal(argv, error));
  }
  const again = repeated(parsed.tokens);
  if (again !== null) return usage(`The option --${again} is given more than once.`);
  return { kind: 'read', values: parsed.values, positionals: parsed.positionals };
}

/** @param {unknown} error */
const isParseError = (error) => error instanceof TypeError && typeof (/** @type {any} */ (error).code) === 'string' && /** @type {any} */ (error).code.startsWith('ERR_PARSE_ARGS_');

/**
 * The sentence for the first argument that strict reading refused, found again in a lenient reading by the rules
 * strict reading keeps: a name that is no option, a value given to an option that takes none, an option without its
 * value, and a value in the next argument that starts with a dash. A lone "-" is taken as a value, and so is a value
 * written with "=" or joined to a short option (-o-photo.png).
 * @param {string[]} argv
 * @param {unknown} error the strict reading's error, thrown on when no rule finds the argument (a mistake of this
 *   function, not of the person)
 */
function refusal(argv, error) {
  const { tokens } = parseArgs({ args: argv, options: OPTIONS, strict: false, allowPositionals: true, tokens: true });
  for (const token of tokens) {
    if (token.kind !== 'option') continue;
    if (!Object.hasOwn(OPTIONS, token.name)) {
      // parseArgs splits a group of short options by UTF-16 code units, so a character outside the Basic Multilingual
      // Plane comes as half of a pair; the sentence quotes the whole argument then
      const typed = token.rawName.isWellFormed() ? token.rawName : argv[token.index];
      return `${quote(typed)} is not an option of this command; --help lists them.`;
    }
    const { type } = OPTIONS[/** @type {keyof typeof OPTIONS} */ (token.name)];
    if (type === 'boolean') {
      if (token.value !== undefined) return `--${token.name} takes no value.`;
      continue;
    }
    if (token.value === undefined) return `--${token.name} needs a value.`;
    if (!token.inlineValue && token.value.length > 1 && token.value.startsWith('-')) {
      // the long name joined with "=" is the form that works for every option; a short one keeps the "=" in its value
      const joined = `--${token.name}=${token.value}`;
      return `--${token.name} needs a value, and ${quote(token.value)} looks like an option; if it is the value, write ${quote(joined)}.`;
    }
  }
  throw error;
}

/**
 * The name of the first option given more than once, or null.
 * @param {ReturnType<typeof parseArgs>['tokens']} tokens
 */
function repeated(tokens) {
  const seen = new Set();
  for (const token of tokens ?? []) {
    if (token.kind !== 'option') continue;
    if (seen.has(token.name)) return token.name;
    seen.add(token.name);
  }
  return null;
}

/**
 * --list: every model, or those the words match, in the data's order.
 * @param {Record<string, string | boolean | undefined>} values
 * @param {string[]} words
 * @param {Data} data
 * @returns {Plan}
 */
function planList(values, words, data) {
  const other = MAKE_OPTIONS.find((name) => values[name] !== undefined);
  if (other !== undefined) return usage(`--list takes words and --json, not --${other}.`);
  const json = values.json === true;
  if (words.length === 0) return { kind: 'list', models: data.models.map((model) => rowOf(model, data)), json };
  const query = words.join(' ');
  const found = modelsNamed(query, data);
  if (found.kind === 'usage') return found;
  return { kind: 'list', models: found.models.map((model) => rowOf(model, data)), json };
}

/**
 * Making a PNG: the picture, the screen, the tone, the view and where the PNG goes.
 * @param {Record<string, string | boolean | undefined>} values
 * @param {string[]} positionals
 * @param {Data} data
 * @param {Paths} paths
 * @returns {Plan}
 */
function planMake(values, positionals, data, paths) {
  if (positionals.length > 1) {
    const given = positionals.map(quote).join(', ');
    // one word after --device that is not a model's id may be the first word of a name whose other words the shell
    // split off; a value with a space in it was quoted already, and an id is whole
    const device = values.device;
    const split = typeof device === 'string' && ONE_WORD.test(device) && !data.models.some((model) => model.id === device);
    const hint = split ? '; the words of --device go in quotes' : '';
    return usage(`The command takes one picture, but ${positionals.length} are given (${given})${hint}.`);
  }
  const input = positionals[0];
  if (input === undefined || input === '') return usage(`Give a picture, as in: ${COMMAND} photo.jpg --device kobo-libra-colour.`);
  if (input === '-') return usage('The picture is read from a file, not from standard input; give a file.');

  const screen = screenFor(values, data);
  if (screen.kind === 'usage') return screen;
  const { device } = screen;

  const tone = typeof values.tone === 'string' ? values.tone : DEFAULT_TONE;
  if (!isTone(tone)) return usage(`The tone ${quote(tone)} is not one of ${TONE_IDS.join(', ')}.`);
  if (tone === 'colour' && !device.colour) {
    return usage(device.name === undefined
      ? 'The tone colour needs a colour screen; add --colour-screen if this one shows colour.'
      : `The tone colour needs a colour screen, and the ${device.name} is not listed with one.`);
  }

  // the page's view of a new picture: centred, filling the screen, zoom 1, upright
  const start = newView();

  const fit = typeof values.fit === 'string' ? values.fit : start.fit;
  if (fit !== 'fill' && fit !== 'whole') return usage(`--fit takes fill or whole, not ${quote(fit)}.`);

  const zoomText = typeof values.zoom === 'string' ? values.zoom : String(start.zoom);
  const zoom = numberIn(zoomText, ZOOM.min, ZOOM.max);
  if (zoom === null) return usage(`--zoom takes a number from ${ZOOM.min} to ${ZOOM.max}, not ${quote(zoomText)}.`);

  const atText = typeof values.at === 'string' ? values.at : `${start.cx},${start.cy}`;
  const centre = centreOf(atText);
  if (centre === null) return usage(`--at takes two fractions from 0 to 1 as x,y, such as 0.5,0.5, not ${quote(atText)}.`);

  /** @type {import('../src/geometry.mjs').View} */
  const view = { ...start, zoom, cx: centre.cx, cy: centre.cy, fit, turned: values.turn === true };
  const out = typeof values.out === 'string' ? values.out : fileName(screenOf(device, view));
  if (out === '') return usage('--out needs a file name, or - for standard output.');
  // a name that ends with a separator is a folder's, whether the folder is there or not: refused here, before the
  // picture is read, rather than by the write after the work
  const separator = PATHS[paths].find(([character]) => out.endsWith(character));
  if (separator !== undefined) return usage(`${quote(out)} ends with a ${separator[1]}, so it names a folder; --out takes a file.`);

  return { kind: 'make', input, device, tone, view, out, force: values.force === true };
}

/**
 * The screen from --device or --size.
 * @param {Record<string, string | boolean | undefined>} values
 * @param {Data} data
 * @returns { { kind: 'screen', device: Screen } | { kind: 'usage', message: string } }
 */
function screenFor(values, data) {
  const { device, size } = values;
  if (device !== undefined && size !== undefined) return usage('Give --device or --size, not both.');
  if (values['colour-screen'] !== undefined && size === undefined) {
    return usage('--colour-screen goes with --size; a model in the list already says whether its screen shows colour.');
  }
  if (typeof device === 'string') {
    const found = modelFor(device, data);
    if (found.kind === 'usage') return found;
    const { model } = found;
    return { kind: 'screen', device: { pixels: [model.pixels[0], model.pixels[1]], colour: model.colour, name: model.name } };
  }
  if (typeof size === 'string') return sizeOf(size, values['colour-screen'] === true);
  return usage('Give the screen with --device <id|words> or --size <W>x<H>.');
}

/**
 * The model --device asks for: its id exactly, or words that match exactly one model, or that match several and name
 * exactly one of them in full (src/find.mjs).
 * @param {string} value
 * @param {Data} data
 * @returns { { kind: 'model', model: Data['models'][number] } | { kind: 'usage', message: string } }
 */
function modelFor(value, data) {
  const exact = data.models.find((model) => model.id === value);
  if (exact !== undefined) return { kind: 'model', model: exact };
  const found = modelsNamed(value, data);
  if (found.kind === 'usage') return found;
  const chosen = found.models.length === 1 ? found.models : namedInFull(value, found.models);
  if (chosen.length !== 1) {
    return usage(`${quote(value)} matches ${found.models.length} models (${found.models.map((model) => model.id).join(', ')}); give one of these ids.`);
  }
  return { kind: 'model', model: chosen[0] };
}

/**
 * Every model the words match, in the data's order; at least one.
 * @param {string} query
 * @param {Data} data
 * @returns { { kind: 'models', models: Data['models'] } | { kind: 'usage', message: string } }
 */
function modelsNamed(query, data) {
  const { words, models } = matchingModels(query, data);
  if (words.length === 0) return usage(`${quote(query)} names no maker or model; --list without words shows every model.`);
  if (models.length === 0) return usage(`No model matches ${quote(query)}; --list without words shows every model.`);
  return { kind: 'models', models };
}

/**
 * A screen that is not in the list, from --size: whole pixels in the data's range, held upright.
 * @param {string} value
 * @param {boolean} colour
 * @returns { { kind: 'screen', device: Screen } | { kind: 'usage', message: string } }
 */
function sizeOf(value, colour) {
  const match = PIXELS.exec(value);
  if (match === null) return usage(`--size takes the screen's pixels as <W>x<H>, such as 1264x1680, not ${quote(value)}.`);
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (Math.min(width, height) < SIDE.min || Math.max(width, height) > SIDE.max) {
    return usage(`--size takes ${SIDE.min} to ${SIDE.max} pixels on each side, not ${quote(value)}.`);
  }
  if (width > height) return usage(`--size takes the screen in portrait, its width not larger than its height; ${height}x${width} with --turn is landscape.`);
  return { kind: 'screen', device: { pixels: [width, height], colour } };
}

/**
 * The number a text writes when it lies in [min, max], else null.
 * @param {string} text
 * @param {number} min
 * @param {number} max
 */
function numberIn(text, min, max) {
  if (!DECIMAL.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

/**
 * The centre of the cut from --at ("x,y", fractions of the picture), else null.
 * @param {string} text
 */
function centreOf(text) {
  const parts = text.split(',');
  if (parts.length !== 2) return null;
  const cx = numberIn(parts[0], 0, 1);
  const cy = numberIn(parts[1], 0, 1);
  return cx === null || cy === null ? null : { cx, cy };
}

/**
 * One model as --list gives it.
 * @param {Data['models'][number]} model
 * @param {Data} data
 * @returns {Row}
 */
function rowOf(model, data) {
  const maker = data.makers.find((candidate) => candidate.id === model.maker)?.name ?? model.maker;
  return { id: model.id, maker, model: model.name, width: model.pixels[0], height: model.pixels[1], colour: model.colour };
}

/**
 * The models as lines of text: id, name, pixels held upright and "colour" where the screen shows colour, in columns
 * two spaces apart.
 * @param {Row[]} rows
 */
export function listText(rows) {
  const cells = rows.map((row) => [row.id, row.model, `${row.width}x${row.height}`, row.colour ? 'colour' : '']);
  const widths = [0, 1, 2].map((column) => Math.max(0, ...cells.map((cell) => cell[column].length)));
  return cells.map((cell) => `${cell.map((text, column) => (column < 3 ? text.padEnd(widths[column]) : text)).join('  ').trimEnd()}\n`).join('');
}

/** The models as JSON, an array of rows. @param {Row[]} rows */
export const listJson = (rows) => `${JSON.stringify(rows, null, 2)}\n`;

/**
 * A whole number as the page writes it, a comma between groups of three digits: 12000 is 12,000.
 * @param {number} whole
 */
const grouped = (whole) => String(whole).replace(/\B(?=(?:\d{3})+$)/g, ',');

/** The longest line --help prints: it fits a terminal of 80 columns. */
export const HELP_WIDTH = 80;

/**
 * A sentence broken at its spaces into lines of at most `width` characters; a word longer than that stays whole.
 * @param {string} text
 * @param {number} width
 * @returns {string[]}
 */
function wrapped(text, width) {
  /** @type {string[]} */
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line !== '' && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line === '' ? word : `${line} ${word}`;
    }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * Terms and what they mean as lines of text: the terms in one column, two spaces in from the left, and each meaning
 * beside its term, wrapped to HELP_WIDTH with its further lines under its first.
 * @param {readonly (readonly [string, string])[]} pairs
 */
function termRows(pairs) {
  const termWidth = Math.max(...pairs.map(([term]) => term.length));
  const under = ' '.repeat(2 + termWidth + 2);
  return pairs
    .flatMap(([term, meaning]) => wrapped(meaning, HELP_WIDTH - under.length).map((line, i) => (i === 0 ? `  ${term.padEnd(termWidth)}  ${line}` : `${under}${line}`)))
    .join('\n');
}

/** The text --help prints, in lines of at most HELP_WIDTH characters. */
export function usageText() {
  const megabytes = LIMITS.maxBytes / (1024 * 1024);
  const paragraph = (/** @type {string} */ text) => wrapped(text, HELP_WIDTH).join('\n');
  const options = termRows([
    ['-d, --device <id|words>', "a model's id from --list, its name, or words that match exactly one model"],
    ['    --size <W>x<H>', `a screen that is not in the list: its pixels in portrait, ${SIDE.min} to ${SIDE.max} on each side`],
    ['    --colour-screen', 'with --size: the screen shows colour'],
    ['-t, --tone <tone>', `one of the tones below; default ${DEFAULT_TONE}`],
    ['    --fit <fill|whole>', 'fill the screen (default) or show the whole picture, on white'],
    ['    --zoom <n>', `${ZOOM.min} to ${ZOOM.max}, default ${ZOOM.min}`],
    ['    --at <x,y>', 'the centre of the crop as fractions of the picture from 0 to 1, default 0.5,0.5; 0,0 is the top left corner and 1,1 the bottom right'],
    ['    --turn', 'landscape'],
    ['-o, --out <file>', 'default: marky-sleep-<W>x<H>.png in the current folder, named by the size of the PNG (--turn swaps W and H); - writes the PNG to stdout'],
    ['    --force', 'replace an existing file: the PNG is written to a file beside it, which is then renamed over it'],
    ['    --list', 'the models: id, name, pixels in portrait, and colour where the screen shows it'],
    ['    --json', 'with --list: the models as JSON'],
    ['    --help', 'this text'],
    ['    --version', 'the version'],
  ]);
  const tones = termRows(TONES.map((tone) => /** @type {const} */ ([tone.id, `${tone.name}: ${tone.words}`])));
  return `Usage:
  ${COMMAND} <picture> --device <id|words> [options]
  ${COMMAND} <picture> --size <W>x<H> [--colour-screen] [options]
  ${COMMAND} --list [words...] [--json]
  ${COMMAND} --help
  ${COMMAND} --version

${paragraph(`Makes a sleep screen: a PNG of the picture with exactly the pixels of an e-reader's screen, in one of the tones below. The picture is a JPEG, PNG, WebP, GIF or AVIF file of at most ${megabytes} MB and ${grouped(LIMITS.maxSide)} pixels on its longest side.`)}

Options:
${options}

Tones:
${tones}

${paragraph('It is an error in the arguments when the words match no model, or several where one is needed. Every error is one sentence on stderr.')}
Exit codes: 0 done, 1 the work failed, 2 an error in the arguments.
`;
}
