// The worker of the web page that runs this engine in a browser (the page Sleep screen,
// https://readmarky.com/tools/sleep-screen/): it reads the picture, keeps the working copy and makes the screen's
// pixels and the PNG, so that the page stays answering while it works. Everything happens here, in this tab: the
// picture arrives as a Blob, and only pixels and bytes go back to the page.
//
// Messages from the page. The first three ask for a task and carry its id; the answers carry the same id.
//   { type: 'open', id, blob }                           read the header, refuse or decode, keep the working copy
//   { type: 'render', id, view, device, tone, preview }  the screen's pixels as a preview of preview[0] x preview[1]
//                                                        (an area average of the exact result)
//   { type: 'png', id, view, device, tone }              the PNG of the screen's pixels
//   { type: 'stop', of }                                 the task with id `of` is to stop; no answer of its own
// Answers: { type: 'up', limits } once (the modules are here), then per task any number of 'progress' and exactly
// one of 'opened', 'refused', 'rendered', 'png', 'stopped', 'error'.
//
// Which picture is open, which tasks run and which of them are to stop is one state, changed only by the state
// machine in tasks.mjs: its rules say what a newer render, a newer picture and a Stop do to the tasks still
// running. This file is the shell around it. It turns messages into events, carries out the machine's commands and
// runs the tasks; a task asks the machine at each pause whether it is to stop, the machine decides whether the
// screen's pixels a task offers are kept, and it decides at a task's end whether its answer is sent. The file's first
// HEAD_BYTES are read to refuse it early; a file whose header needs more (a JPEG or an AVIF whose size is written
// further in, a PNG or a WebP whose Exif data may follow) is read whole (header.mjs, needsWholeFile).
//
// Memory: the working copy has at most LIMITS.workPixels pixels (header.mjs, workSize): a larger picture is scaled
// down while the browser decodes it (createImageBitmap with resizeWidth and resizeHeight), and drawn once more on a
// canvas of that size where a browser ignores the resize. RGBA and its grey plane: 5 bytes a pixel, 80 MB at most.
// A WebP or a PNG marked turnInDoubt is the exception: the browser decodes it at its full size (decoded, below).

import { HEAD_BYTES, LIMITS, Refused, Stopped, START, step, mustStop, keptScreen, screenKey, checkPicture, needsWholeFile, workSize, prepareSource, renderScreen, previewOf, encodePng, screenOf, slicer } from '../src/index.mjs';
import { Zlib, unzlibSync, zlibSync } from './vendor/fflate.mjs';

// The engine's types, named from the functions imported above, so that the import stays the one place that names
// the engine's path.
/**
 * @typedef {ReturnType<typeof prepareSource>} Source the open picture
 * @typedef {Parameters<typeof renderScreen>[1]} View
 * @typedef {Parameters<typeof renderScreen>[2]} Device
 * @typedef {Parameters<typeof renderScreen>[3]} Tone
 * @typedef {Parameters<typeof encodePng>[0]} Image the screen's pixels
 * @typedef {Extract<ReturnType<typeof step>['commands'][number], { do: 'start' }>} Start the machine's command to
 *   run a task
 */

// The tasks' own types: the machine passes requests, pictures and answers on without reading them, so it does not
// know their types; this file names them.
/**
 * @typedef { { blob: Blob } } OpenRequest the page's message 'open'
 * @typedef { { view: View, device: Device, tone: Tone } } PngRequest the page's message 'png'
 * @typedef {PngRequest & { preview: number[] }} RenderRequest the page's message 'render'; preview: [width, height]
 * @typedef { { type: 'opened', width: number, height: number, display: ImageBitmap }
 *   | { type: 'rendered', screen: number[],
 *       preview: { data: Uint8ClampedArray<ArrayBuffer>, width: number, height: number } }
 *   | { type: 'png', bytes: Uint8Array<ArrayBuffer> }
 *   | { type: 'stopped' }
 *   | { type: 'refused', code: Refused['code'] }
 *   | { type: 'error', message: string } } Answer what a task answers the page, without its id
 * @typedef { { answer: Answer, picture?: Source } } End how a task ended; an open that ended with 'opened' brings
 *   its picture
 * @typedef {(id: number, request: unknown, picture: unknown) => Promise<End>} Task a task as the machine starts it,
 *   with the request and the picture it was given and does not read
 */

/** `display`, the copy without a tone that an open sends to the page to show, is at most this long on either side */
const DISPLAY = 2048;
/** how long the worker computes before it reports progress and reads its messages */
const SLICE_MS = 24;

/** The one state of this worker. Only dispatch() assigns it. */
let state = START;

/**
 * Feeds an event to the state machine and carries out what it asks for.
 * @param {Parameters<typeof step>[1]} event
 */
function dispatch(event) {
  const next = step(state, event);
  state = next.state;
  for (const command of next.commands) {
    if (command.do === 'start') start(command);
    else if (command.do === 'post') postMessage({ id: command.id, ...command.answer }, transferOf(/** @type {Answer} */ (command.answer)));
    else if (command.do === 'drop') /** @type {ImageBitmap | undefined} */ (command.answer.display)?.close();
  }
}

/**
 * What moves to the page with an answer instead of being copied.
 * @param {Answer} answer
 * @returns {Transferable[]}
 */
function transferOf(answer) {
  if (answer.type === 'opened') return [answer.display];
  if (answer.type === 'rendered') return [answer.preview.data.buffer];
  if (answer.type === 'png') return [answer.bytes.buffer];
  return [];
}

const TASKS = { open, render, png };

/**
 * Runs a task to its end and tells the machine how it ended.
 * @param {Start} command
 */
async function start({ id, kind, request, picture }) {
  let end;
  try {
    end = await /** @type {Task} */ (TASKS[kind])(id, request, picture);
  } catch (err) {
    if (err instanceof Stopped) end = { answer: { type: 'stopped' } };
    else if (err instanceof Refused) end = { answer: { type: 'refused', code: err.code } };
    else end = { answer: { type: 'error', message: err instanceof Error ? err.message : String(err) } };
  }
  dispatch({ type: 'ended', id, ...end });
}

// Tasks run in slices of SLICE_MS and pause for the message queue in between (slices.mjs); several may run at once.
const slices = slicer({ sliceMs: SLICE_MS });

/**
 * Runs a generator of the engine to its end, reporting progress mapped onto [from, to]; throws Stopped at a pause
 * at which the task is to stop.
 * @template T
 * @param {Generator<number, T>} gen
 * @param {number} id
 * @param {number} from
 * @param {number} to
 * @returns {Promise<T>}
 */
function drive(gen, id, from, to) {
  return slices.drive(gen, {
    progress: (fraction) => postMessage({ id, type: 'progress', fraction: from + (to - from) * fraction }),
    stopped: () => mustStop(state, id),
  });
}

/**
 * The screen's pixels of a view: the ones kept for this picture, or made now and offered to the machine to keep
 * (it keeps them only while this task is not marked and this picture is the open one).
 * @param {number} id
 * @param {Source} picture
 * @param {PngRequest} request
 * @param {number} from
 * @param {number} to
 * @returns {Promise<Image>}
 */
async function screenPixels(id, picture, { view, device, tone }, from, to) {
  const key = screenKey(view, device, tone);
  const kept = /** @type {Image | null} */ (keptScreen(state, picture, key));
  if (kept) return kept;
  const image = await drive(renderScreen(picture, view, device, tone), id, from, to);
  dispatch({ type: 'screen', id, picture, key, image });
  return image;
}

/**
 * The file's header, checked: throws Refused for a file checkPicture refuses or that cannot be read.
 * @param {Blob} blob
 */
async function headerOf(blob) {
  try {
    let head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
    if (needsWholeFile(head, blob.size)) head = new Uint8Array(await blob.arrayBuffer());
    return checkPicture({ size: blob.size, bytes: head });
  } catch (err) {
    throw err instanceof Refused ? err : new Refused('not-readable');
  }
}

/**
 * Opens a picture: checks its header, decodes it to the working copy and makes `display`, a copy without a tone and
 * at most DISPLAY on its longest side that goes to the page with the answer 'opened'.
 * @param {number} id
 * @param {OpenRequest} request
 * @returns {Promise<End>}
 */
async function open(id, { blob }) {
  // The machine drops whatever a marked open brings at its end; stopping after an await only saves the work that
  // would follow.
  const info = await headerOf(blob);
  if (mustStop(state, id)) throw new Stopped();
  let bitmap;
  try {
    bitmap = await decoded(blob, info);
  } catch {
    throw new Refused('not-readable');
  }
  if (mustStop(state, id)) {
    bitmap.close();
    throw new Stopped();
  }
  const { canvas, size, rgba } = workingCopy(bitmap);
  const picture = prepareSource(rgba, size.width, size.height);
  // display: the working copy without a tone, at most DISPLAY on its longest side
  const k = Math.min(1, DISPLAY / Math.max(size.width, size.height));
  const display = await createImageBitmap(canvas, { resizeWidth: Math.max(1, Math.round(size.width * k)), resizeHeight: Math.max(1, Math.round(size.height * k)), resizeQuality: 'high' });
  return { answer: { type: 'opened', width: size.width, height: size.height, display }, picture };
}

/**
 * The picture as the browser decodes and shows it (its orientation applied), asked at the working size.
 *
 * A WebP or a PNG marked turnInDoubt (header.mjs) asks for a quarter turn in its Exif data, and browsers do not
 * agree whether they apply it there: the header cannot know whether this browser gives width x height or height x
 * width, and a size asked in the other shape stretches the picture. So it is decoded without a size asked, in the
 * shape this browser gives, and then scaled to the working size from that shape, with the same resizeQuality as
 * every other picture (where a browser ignores that resize, workingCopy scales it). The cost is memory, for this
 * rare kind of file only: the full picture as RGBA for a moment, at most 12,000 x 12,000 pixels (LIMITS.maxSide),
 * which is 576 MB, beside the working size's 64 MB. Where createImageBitmap rejects it at its full size, open
 * refuses the picture as not readable.
 * @param {Blob} blob
 * @param {ReturnType<typeof checkPicture>} info
 * @returns {Promise<ImageBitmap>}
 */
async function decoded(blob, info) {
  if (!info.turnInDoubt) {
    const asked = workSize(info);
    return createImageBitmap(blob, { resizeWidth: asked.width, resizeHeight: asked.height, resizeQuality: 'high', imageOrientation: 'from-image' });
  }
  const full = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const asked = workSize({ width: full.width, height: full.height });
  if (asked.width === full.width && asked.height === full.height) return full;
  try {
    return await createImageBitmap(full, { resizeWidth: asked.width, resizeHeight: asked.height, resizeQuality: 'high' });
  } finally {
    full.close();
  }
}

/**
 * The working copy of a decoded picture: its pixels, opaque, on a canvas of the working size. Closes the bitmap,
 * also when drawing fails.
 * @param {ImageBitmap} bitmap
 */
function workingCopy(bitmap) {
  try {
    // At the size the browser decoded, where that keeps to the limit: a browser may apply the orientation after the
    // resize (width and height swapped) or ignore the resize (the full size): then the copy is the decoded picture's
    // own shape, scaled down to the limit here.
    const size = workSize({ width: bitmap.width, height: bitmap.height });
    const canvas = new OffscreenCanvas(size.width, size.height);
    // a new canvas has no other context, so getContext gives a 2d one, not null
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
    // opaque: a picture with transparency is laid on white, as the screen's paper
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(bitmap, 0, 0, size.width, size.height);
    return { canvas, size, rgba: ctx.getImageData(0, 0, size.width, size.height).data };
  } finally {
    bitmap.close();
  }
}

/**
 * The screen's pixels of a view, as a preview at the size the page shows them.
 * @param {number} id
 * @param {RenderRequest} request
 * @param {Source} picture
 * @returns {Promise<End>}
 */
async function render(id, request, picture) {
  const image = await screenPixels(id, picture, request, 0, 0.9);
  const small = await drive(previewOf(image, request.preview[0], request.preview[1]), id, 0.9, 1);
  return { answer: { type: 'rendered', screen: screenOf(request.device, request.view), preview: { data: small.data, width: small.width, height: small.height } } };
}

/**
 * The PNG of the screen's pixels of a view.
 * @param {number} id
 * @param {PngRequest} request
 * @param {Source} picture
 * @returns {Promise<End>}
 */
async function png(id, request, picture) {
  const image = await screenPixels(id, picture, request, 0, 0.7);
  const bytes = await drive(encodePng(image, { Zlib, zlibSync, unzlibSync }), id, 0.7, 1);
  return { answer: { type: 'png', bytes } };
}

onmessage = ({ data: message }) => {
  if (message.type === 'stop') dispatch({ type: 'stop', of: message.of });
  else dispatch({ type: 'asked', id: message.id, kind: message.type, request: message });
};

postMessage({ type: 'up', limits: { maxBytes: LIMITS.maxBytes } });
