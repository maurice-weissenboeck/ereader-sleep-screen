// The command ereader-sleep-screen as a function: the arguments and the world it may touch (io) in, the exit code
// out. Everything outside the process comes through io, so the tests run the whole command on files in memory; bin.mjs
// builds the real io. Our code reads no environment variable, and neither the time, the terminal nor the locale: the
// same picture, the same arguments and the same versions of sharp and fflate give the same PNG bytes. libvips, under
// sharp, reads its own VIPS_* debugging variables, which can print to stdout.
//
// Output: --help, --version and --list print to stdout. Making a PNG prints one line to stderr when it is done, with
// the file and its pixel size, so stdout carries nothing but the PNG with --out -. Every failure is one sentence on
// stderr. Exit codes: 0 done, 1 the work failed (a file, the picture, the output), 2 an error in the arguments.

import { dirname } from 'node:path';

import { Zlib, unzlibSync, zlibSync } from 'fflate';

import { LIMITS, pngOf, prepareSource, screenOf } from '../src/index.mjs';
import { VERSION, listJson, listText, plan, quote, usageText } from './args.mjs';
import { decode } from './decode.mjs';

export const EXIT = Object.freeze({ done: 0, failed: 1, usage: 2 });

/**
 * @typedef {object} Io
 * @property {(chunk: string | Uint8Array) => Promise<void>} stdout rejects with the stream's error (EPIPE when the
 *   reader has gone)
 * @property {(text: string) => Promise<void>} stderr never rejects: when the reader has gone the text is lost, and
 *   the exit code stays the one of the work
 * @property {(file: string, most: number) => Promise<Uint8Array>} readFile at most `most` bytes from the start of the
 *   file: all of a shorter file, exactly `most` of a longer one; rejects with a Node file system error (its `code`:
 *   ENOENT, EISDIR, EACCES, ...)
 * @property {(file: string, bytes: Uint8Array, options: { overwrite: boolean }) => Promise<void>} writeFile leaves
 *   either all of the bytes in the file or what was there before (nothing, when overwrite is false); rejects with
 *   EEXIST when something is there and overwrite is false, else as readFile. With overwrite the bytes go first to a
 *   new file beside it, whose name is the error's `path` when the write fails there: EEXIST when something is at that
 *   name, ENAMETOOLONG when the name is too long for the folder.
 * @property {(file: string) => Promise<'none' | 'file' | 'folder'>} entry what is at a path as the person sees it:
 *   a folder, also a symbolic link to one; anything else ('file'), also a symbolic link to a file or one whose target
 *   is gone, which the PNG replaces with --force; or nothing
 * @property {(file: string) => Promise<boolean>} isFolder whether a path names a folder, a symbolic link followed
 * @property {(a: string, b: string) => Promise<boolean>} sameFile whether both paths exist and name the same file
 * @property {import('./args.mjs').Paths} paths the rules of the machine's paths, by which the arguments are read
 * @property {import('./args.mjs').Data} data the device data
 */

/**
 * Runs the command.
 * @param {string[]} argv the arguments after the command's name
 * @param {Io} io
 * @returns {Promise<number>} the exit code
 */
export async function run(argv, io) {
  const step = plan(argv, io.data, io.paths);
  switch (step.kind) {
    case 'help':
      return print(io, usageText());
    case 'version':
      return print(io, `${VERSION}\n`);
    case 'list':
      return print(io, step.json ? listJson(step.models) : listText(step.models));
    case 'usage':
      return fail(io, step.message, EXIT.usage);
    case 'make':
      return make(step, io);
  }
}

/**
 * Reads the picture, makes the PNG and writes it. Before the picture is read, outputProblem refuses an output the PNG
 * may not or cannot go to: a folder at its name (also through a symbolic link), a folder to put it in that is not
 * there, the picture itself, and a file that is there when --force is not given; a name that ends with a separator
 * never gets here (args.mjs). What only the write finds still stops the command after the work: no permission to
 * write, a full disk, a file or folder that appears at the name or a folder that goes away in the meantime, and with
 * --force something at the name the PNG is written to first, or that name too long for the folder.
 * @param {Extract<import('./args.mjs').Plan, { kind: 'make' }>} step
 * @param {Io} io
 */
async function make(step, io) {
  const toStdout = step.out === '-';
  if (!toStdout) {
    const problem = await outputProblem(step, io);
    if (problem !== null) return fail(io, problem, EXIT.failed);
  }

  // one byte more than the page takes, so that a larger file is refused with the page's sentence and never read whole
  const read = await attempt(() => io.readFile(step.input, LIMITS.maxBytes + 1));
  if (read.kind === 'failed') return fail(io, readProblem(read.code, step.input), EXIT.failed);

  const picture = await decode(read.value);
  if (picture.kind === 'refused') return fail(io, picture.message, EXIT.failed);

  const source = prepareSource(picture.rgba, picture.width, picture.height);
  const png = pngOf(source, step.view, step.device, step.tone, { Zlib, zlibSync, unzlibSync });

  const written = toStdout ? await attempt(() => io.stdout(png)) : await attempt(() => io.writeFile(step.out, png, { overwrite: step.force }));
  if (written.kind === 'failed') {
    return fail(io, toStdout ? stdoutProblem(written.code) : writeProblem(written, step.out, step.force), EXIT.failed);
  }

  const [width, height] = screenOf(step.device, step.view);
  const where = toStdout ? 'the PNG to standard output' : quote(step.out);
  const forDevice = step.device.name === undefined ? '' : ` for the ${step.device.name}`;
  await io.stderr(`Wrote ${where}, ${width} x ${height} pixels${forDevice}.\n`);
  return EXIT.done;
}

/**
 * Text to stdout; a failed write is the work failing.
 * @param {Io} io
 * @param {string} text
 */
async function print(io, text) {
  const written = await attempt(() => io.stdout(text));
  if (written.kind === 'failed') return fail(io, stdoutProblem(written.code), EXIT.failed);
  return EXIT.done;
}

/**
 * One sentence to stderr, and the exit code.
 * @param {Io} io
 * @param {string} message
 * @param {number} code
 */
async function fail(io, message, code) {
  await io.stderr(`${message}\n`);
  return code;
}

/**
 * @typedef { { kind: 'failed', code: string, path: string | undefined } } Failed an operation that failed: the code
 *   of its error, and the file the error names when it names one (Node's `path`)
 */

/**
 * The result of an operation of the file system or a stream, or the error it failed with. An error without a Node
 * error code is not the world refusing but a mistake of the program, and is thrown on.
 * @template T
 * @param {() => Promise<T>} operation
 * @returns {Promise<{ kind: 'done', value: T } | Failed>}
 */
async function attempt(operation) {
  try {
    return { kind: 'done', value: await operation() };
  } catch (error) {
    const { code, path } = /** @type {any} */ (error) ?? {};
    if (typeof code !== 'string') throw error;
    return { kind: 'failed', code, path: typeof path === 'string' ? path : undefined };
  }
}

/**
 * Why the PNG may not or cannot go to the file given with --out, or null. Asked before the work, in this order: a
 * folder is at the name, or a symbolic link to one; nothing is there, and the folder it would go in is not there (or
 * is no folder); the file is the picture itself, which even --force does not replace; a file is there and --force is
 * not given.
 * @param {Extract<import('./args.mjs').Plan, { kind: 'make' }>} step
 * @param {Io} io
 * @returns {Promise<string | null>}
 */
async function outputProblem(step, io) {
  const found = await io.entry(step.out);
  if (found === 'folder') return folderMessage(step.out);
  if (found === 'none') return (await io.isFolder(dirname(step.out))) ? null : noFolderMessage(step.out);
  if (await io.sameFile(step.input, step.out)) return `${quote(step.out)} is the picture itself; give another file with --out.`;
  return step.force ? null : existsMessage(step.out);
}

/** @param {string} file */
const existsMessage = (file) => `${quote(file)} already exists; --force overwrites it.`;

/** @param {string} file */
const folderMessage = (file) => `${quote(file)} is a folder; --out takes a file.`;

/** @param {string} file */
const noFolderMessage = (file) => `${quote(file)} cannot be written: there is no folder ${quote(dirname(file))}.`;

/**
 * Why the picture could not be read, in one sentence.
 * @param {string} code a Node file system error code
 * @param {string} file
 */
function readProblem(code, file) {
  if (code === 'ENOENT') return `There is no file ${quote(file)}.`;
  if (code === 'EISDIR') return `${quote(file)} is a folder, not a picture.`;
  if (code === 'EACCES' || code === 'EPERM') return `Reading ${quote(file)} is not permitted.`;
  return `${quote(file)} cannot be read (${code}).`;
}

/**
 * Why the PNG could not be written, in one sentence.
 * @param {Failed} failed the write's error
 * @param {string} file
 * @param {boolean} overwrite whether --force was given
 */
function writeProblem({ code, path }, file, overwrite) {
  if (code === 'EEXIST' && !overwrite) return existsMessage(file);
  // with --force only the file the PNG is written to first can be in the way, and the error names it
  if (code === 'EEXIST' && path !== undefined) return `${quote(path)} is in the way: the PNG is written there before it replaces ${quote(file)}.`;
  // with --force that file's name is longer than the output's, so it can be too long for the folder where the
  // output's name is not
  if (code === 'ENAMETOOLONG' && overwrite && path !== undefined && path !== file) {
    return `The name ${quote(path)} is too long: the PNG is written there before it replaces ${quote(file)}.`;
  }
  if (code === 'ENOENT' || code === 'ENOTDIR') return noFolderMessage(file);
  if (code === 'EISDIR') return folderMessage(file);
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return `Writing ${quote(file)} is not permitted.`;
  return `${quote(file)} cannot be written (${code}).`;
}

/** @param {string} code the stream's error code */
const stdoutProblem = (code) => `Cannot write to standard output (${code}).`;
