#!/usr/bin/env node
// The executable of the command ereader-sleep-screen: the real io for main.mjs (the files through files.mjs, stdout
// and stderr of this process, the rules of this machine's paths, the device data next to the engine), then the
// command. It sets the exit code and lets Node end the process on its own, so a PNG on its way to a pipe is written
// whole first.

import { readFileSync } from 'node:fs';

import { create, entry, isFolder, readAtMost, replace, sameFile } from './files.mjs';
import { run } from './main.mjs';

/** The device data, found from this file. */
const DEVICES = new URL('../data/devices.json', import.meta.url);

/**
 * Writes to a stream and waits until it is written; rejects with the stream's error.
 * @param {NodeJS.WriteStream} stream
 * @returns {(chunk: string | Uint8Array) => Promise<void>}
 */
const writerTo = (stream) => (chunk) =>
  new Promise((resolve, reject) => {
    stream.write(chunk, (error) => (error ? reject(error) : resolve()));
  });

/**
 * Writes to stderr and waits until the write is done or has failed. A reader of stderr that has gone loses the text and
 * changes nothing else: the exit code stays the one of the work.
 * @param {string} text
 * @returns {Promise<void>}
 */
const toStderr = (text) =>
  new Promise((resolve) => {
    process.stderr.write(text, () => resolve());
  });

// A reader that goes away early (… | head) fails the write with EPIPE. For stdout the write's callback hands the
// error to run, which says so in one sentence; for stderr toStderr lets it go. The same error also comes as the
// stream's 'error' event, which would end the process with a stack trace when nothing listens; it is answered here for
// both.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

/** @type {import('./main.mjs').Io} */
const io = {
  stdout: writerTo(process.stdout),
  stderr: toStderr,
  readFile: readAtMost,
  // with --force the PNG goes through a part file of its own and then replaces the output, a symbolic link to a file
  // too (a link to a folder is refused before, as a folder)
  writeFile: (file, bytes, { overwrite }) => (overwrite ? replace(file, bytes) : create(file, bytes)),
  entry,
  isFolder,
  sameFile,
  // on Windows a backslash ends a folder's name as a slash does
  paths: process.platform === 'win32' ? 'windows' : 'posix',
  data: JSON.parse(readFileSync(DEVICES, 'utf8')),
};

process.exitCode = await run(process.argv.slice(2), io);
