// The engine in Node, with the same modules that the worker of the page readmarky.com/tools/sleep-screen runs: the
// exact pixel size for every model of the device data, upright and turned; the tones; valid and deterministic PNG
// bytes; the bands the work comes in and the slices the worker runs it in; the header reader and the limits.
// Run: npm test, which runs the files one after the other.
//
// Kept cheap on purpose: the whole pipeline runs on small synthetic screens, and once at full size (the largest
// screen of the data, turned). Every model's own size is checked where the size is decided (screenOf, the cut of
// the picture, the file name), because from there on the pipeline takes W and H as given: resample allocates
// exactly W x H, the tone keeps the image, and the PNG header is written from the image (the small screens and the
// full-size run below show that end to end). Encoding every model at full pixels, upright and turned, would cost
// about a minute of CPU and show nothing these checks do not. This file takes about 2 s.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fflate from 'fflate';

import {
  HEAD_BYTES,
  LIMITS,
  REFUSALS,
  Refused,
  Stopped,
  TONES,
  TONE_IDS,
  applyTone,
  checkPicture,
  encodePng,
  needsWholeFile,
  slicer,
  fileName,
  makePng,
  moveView,
  newView,
  pictureInfo,
  pieceOf,
  pngOf,
  prepareSource,
  BAND,
  previewOf,
  renderScreen,
  resample,
  run,
  screenOf,
  sourceRect,
  tonesFor,
  workSize,
  zoomView,
} from '../src/index.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = JSON.parse(readFileSync(path.join(HERE, '..', 'data', 'devices.json'), 'utf8'));

/** A picture with smooth steps and fine detail: a diagonal gradient, a ring and a checkered corner, w x h, opaque. */
function picture(w, h) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const ring = Math.abs(Math.hypot(x - w / 2, y - h / 2) - Math.min(w, h) / 3) < 3;
      const check = x < w / 5 && y < h / 5 && ((x >> 2) + (y >> 2)) % 2 === 0;
      rgba[p] = ring ? 20 : check ? 240 : (x * 255) / w;
      rgba[p + 1] = ring ? 20 : check ? 240 : (y * 255) / h;
      rgba[p + 2] = ring ? 200 : check ? 240 : 255 - ((x + y) * 255) / (w + h);
      rgba[p + 3] = 255;
    }
  }
  return prepareSource(rgba, w, h);
}
const SOURCE = picture(320, 240);

/** Small screens with odd sizes, grey and colour: the whole pipeline runs on these. */
const GREY = { id: 'small-grey', pixels: [201, 263], colour: false };
const COLOUR = { id: 'small-colour', pixels: [240, 317], colour: true };

/** The chunks of a PNG, its CRCs checked. */
function chunks(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  for (let at = 8; at < bytes.length; ) {
    const len = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + len);
    const crc = view.getUint32(at + 8 + len);
    let c = 0xffffffff;
    for (const b of bytes.subarray(at + 4, at + 8 + len)) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    assert.equal((c ^ 0xffffffff) >>> 0, crc, `CRC of ${type}`);
    out.push({ type, body });
    at += 12 + len;
  }
  return out;
}
/** width, height, colour type and the unfiltered samples of a PNG this engine wrote */
function readPng(bytes) {
  const list = chunks(bytes);
  assert.equal(list[0].type, 'IHDR');
  assert.equal(list.at(-1).type, 'IEND');
  assert.ok(list.slice(1, -1).every((c) => c.type === 'IDAT'), list.map((c) => c.type).join(' '));
  const h = new DataView(list[0].body.buffer, list[0].body.byteOffset, 13);
  const width = h.getUint32(0);
  const height = h.getUint32(4);
  const type = list[0].body[9];
  assert.equal(list[0].body[8], 8, 'bit depth');
  const ch = type === 2 ? 3 : 1;
  const raw = fflate.unzlibSync(new Uint8Array(Buffer.concat(list.slice(1, -1).map((c) => c.body))));
  assert.equal(raw.length, height * (width * ch + 1));
  const samples = new Uint8Array(width * height * ch);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * (width * ch + 1)], 0, 'filter 0');
    samples.set(raw.subarray(y * (width * ch + 1) + 1, (y + 1) * (width * ch + 1)), y * width * ch);
  }
  return { width, height, type, samples };
}

describe('the exact size', () => {
  test('every model of the device data, upright and turned: the screen, the cut of the picture and the file name', () => {
    assert.ok(DATA.models.length >= 40);
    for (const device of DATA.models) {
      for (const turned of [false, true]) {
        for (const fit of ['fill', 'whole']) {
          const view = { ...newView(), turned, fit };
          const screen = screenOf(device, view);
          const want = turned ? [device.pixels[1], device.pixels[0]] : [device.pixels[0], device.pixels[1]];
          assert.deepEqual(screen, want, `${device.id}${turned ? ' turned' : ''}`);
          // the cut has the screen's shape, so the screen's pixels are never stretched
          const r = sourceRect(SOURCE, screen, view);
          assert.ok(Math.abs(r.sw / r.sh - want[0] / want[1]) < 1e-9, `${device.id} ${fit}`);
          assert.equal(fileName(screen), `marky-sleep-${want[0]}x${want[1]}.png`);
        }
      }
    }
  });

  test('the whole pipeline on small screens of odd sizes, upright and turned, in every tone: a PNG of exactly W x H', () => {
    for (const device of [GREY, COLOUR]) {
      for (const turned of [false, true]) {
        for (const tone of tonesFor(device).map((t) => t.id)) {
          const view = { ...newView(), turned };
          const { width, height, type, samples } = readPng(pngOf(SOURCE, view, device, tone, fflate));
          assert.deepEqual([width, height], screenOf(device, view), `${device.id} ${tone}${turned ? ' turned' : ''}`);
          assert.equal(type, tone === 'colour' ? 2 : 0);
          assert.equal(samples.length, width * height * (tone === 'colour' ? 3 : 1));
        }
      }
    }
  });

  test('a zoomed, moved and whole-picture view keeps the size', () => {
    for (const view of [{ ...newView(), zoom: 6, cx: 0, cy: 1 }, { ...newView(), fit: 'whole' }, { ...newView(), fit: 'whole', turned: true, zoom: 3 }]) {
      const { width, height } = readPng(pngOf(SOURCE, view, GREY, 'grey16', fflate));
      assert.deepEqual([width, height], screenOf(GREY, view), JSON.stringify(view));
    }
  });

  test('once at full size: the largest screen of the data, turned, in Dithered; the work comes in bands', () => {
    const largest = DATA.models.reduce((a, d) => (d.pixels[0] * d.pixels[1] > a.pixels[0] * a.pixels[1] ? d : a));
    const view = { ...newView(), turned: true };
    // the generator the worker drives: it pauses at least once per BAND rows of each step (resample, tone, PNG), so
    // the worker can report progress between them and stop there when it is told to (slices.mjs)
    const gen = makePng(SOURCE, view, largest, 'dither', fflate);
    let steps = 0;
    let step;
    while (!(step = gen.next()).done) steps += 1;
    const png = step.value;
    assert.ok(steps >= 3 * Math.floor(largest.pixels[0] / BAND), `${steps} pauses for ${largest.pixels[0]} rows`);
    const { width, height, type, samples } = readPng(png);
    assert.deepEqual([width, height], [largest.pixels[1], largest.pixels[0]]);
    assert.equal(type, 0);
    // a few pixels: corners and centre are among the 16 greys
    for (const i of [0, width - 1, (height - 1) * width, width * height - 1, Math.floor((height / 2) * width + width / 2)]) assert.equal(samples[i] % 17, 0);
  });
});

describe('the tones', () => {
  test('each tone allows only its greys or colours; the order the page offers them in', () => {
    for (const device of [GREY, COLOUR]) {
      for (const tone of tonesFor(device).map((t) => t.id)) {
        const { samples, type } = readPng(pngOf(SOURCE, newView(), device, tone, fflate));
        const values = new Set(samples);
        if (tone === 'bw') assert.deepEqual([...values].sort((a, b) => a - b), [0, 255], `${device.id} ${tone}`);
        else for (const v of values) assert.equal(v % 17, 0, `${device.id} ${tone}: ${v}`);
        assert.equal(type, tone === 'colour' ? 2 : 0);
        // the 16-level tones use more than half of the levels on a gradient
        if (tone === 'dither' || tone === 'grey16') assert.ok(values.size > 8, `${device.id} ${tone}: ${values.size} levels`);
      }
    }
    assert.deepEqual(tonesFor({ colour: true }).map((t) => t.id), ['colour', 'dither', 'grey16', 'bw']);
    assert.deepEqual(tonesFor({ colour: false }).map((t) => t.id), ['dither', 'grey16', 'bw']);
    assert.deepEqual(TONES.map((t) => t.name), ['Dithered', 'Plain', 'Black and white', 'Colour']);
  });

  test('Colour is refused on a device without a colour screen', () => {
    assert.throws(() => run(renderScreen(SOURCE, newView(), GREY, 'colour')), /without a colour screen/);
  });

  test('a tone that is none of the tones is refused at the first step, before the picture is resampled', () => {
    // GREY has more than BAND rows, so a resample before the check would yield a fraction first
    assert.ok(GREY.pixels[1] > BAND);
    for (const steps of [renderScreen(SOURCE, newView(), GREY, 'sepia'), makePng(SOURCE, newView(), GREY, 'sepia', fflate)]) {
      assert.throws(() => steps.next(), /^Error: unknown tone sepia$/);
    }
  });

  test('dithering keeps the average grey of a flat picture; Plain rounds it to one level', () => {
    const flat = prepareSource(new Uint8ClampedArray(64 * 64 * 4).map((_, i) => (i % 4 === 3 ? 255 : 100)), 64, 64);
    const device = { pixels: [300, 400], colour: false };
    const dith = run(renderScreen(flat, newView(), device, 'dither'));
    const mean = dith.data.reduce((a, b) => a + b, 0) / dith.data.length;
    assert.ok(Math.abs(mean - 100) < 0.5, String(mean));
    const plain = run(renderScreen(flat, newView(), device, 'grey16'));
    assert.deepEqual([...new Set(plain.data)], [102]);
  });

  test('the whole picture (fit whole) leaves the rest of the screen white', () => {
    const dark = prepareSource(new Uint8ClampedArray(400 * 40 * 4).map((_, i) => (i % 4 === 3 ? 255 : 30)), 400, 40);
    const device = { pixels: [300, 400], colour: false };
    const img = run(renderScreen(dark, { ...newView(), fit: 'whole' }, device, 'grey16'));
    // the picture is 10 times as wide as tall: on a 300 x 400 screen it is 30 rows high in the middle
    assert.ok(img.data.subarray(0, 300 * 150).every((v) => v === 255));
    assert.ok(img.data.subarray(300 * 200, 300 * 201).every((v) => v === 34));
  });
});

// The first 16 hex digits of the sha256 of the PNGs in the test below: one for each tone, and among them each path of
// the view (the whole picture on white, turned, zoomed, moved off the centre). A change of the resampling, a tone, the
// PNG writer or the deflate level changes one of them: change it on purpose only, and say why in the commit.
const PINS = Object.freeze([
  { tone: 'dither', device: GREY, view: newView(), hash: 'e4d1f16f04c58987' },
  { tone: 'grey16', device: GREY, view: { ...newView(), fit: 'whole' }, hash: '5e50a4600e868f0d' },
  { tone: 'bw', device: GREY, view: { ...newView(), turned: true, zoom: 2.5, cx: 0.2, cy: 0.7 }, hash: '3dc7c7c971e98d02' },
  { tone: 'colour', device: COLOUR, view: { ...newView(), turned: true, zoom: 1.5, cx: 0.8, cy: 0.3 }, hash: '3729a71adc0bb39e' },
]);

describe('the same input gives the same bytes', () => {
  test('twice the same PNG; the bytes of each tone are pinned, and each path of the view is among them', () => {
    const again = picture(320, 240);
    for (const { tone, device, view, hash: pinned } of PINS) {
      const a = pngOf(SOURCE, view, device, tone, fflate);
      assert.deepEqual(a, pngOf(again, view, device, tone, fflate), tone);
      const hash = createHash('sha256').update(a).digest('hex').slice(0, 16);
      assert.equal(hash, pinned, `${tone}: the pinned hash is ${pinned}, these bytes give ${hash}`);
    }
    assert.deepEqual(PINS.map((pin) => pin.tone), TONE_IDS);
    assert.ok(PINS.some((pin) => pin.view.fit === 'whole'), 'the whole picture on white');
    assert.ok(PINS.some((pin) => pin.view.turned), 'turned');
    // zoomed and moved: centred at the same zoom the bytes differ, so keeping the cut inside the picture did not undo
    // the move
    const moved = PINS.filter((pin) => pin.view.zoom > 1 && (pin.view.cx !== 0.5 || pin.view.cy !== 0.5));
    assert.ok(moved.length > 0, 'zoomed and moved');
    for (const { tone, device, view } of moved) {
      assert.notDeepEqual(pngOf(SOURCE, { ...view, cx: 0.5, cy: 0.5 }, device, tone, fflate), pngOf(SOURCE, view, device, tone, fflate), tone);
    }
  });

  test('the generator with its pauses and the run at once give the same bytes; progress only grows, up to 1', () => {
    const big = { pixels: [300, 1200], colour: true };
    const gen = makePng(SOURCE, newView(), big, 'colour', fflate);
    const seen = [];
    let step;
    while (!(step = gen.next()).done) seen.push(step.value);
    assert.deepEqual(step.value, pngOf(SOURCE, newView(), big, 'colour', fflate));
    assert.ok(seen.length > 10 && seen.every((v, i) => v >= 0 && v <= 1 && (i === 0 || v >= seen[i - 1])), seen.join(' '));
    assert.equal(seen.at(-1), 1);
  });
});

describe('the slices the worker computes in', () => {
  // a generator of n steps that records the order in which the tasks advance
  function* counting(name, n, log) {
    for (let i = 1; i <= n; i++) {
      log.push(name);
      yield i / n;
    }
    return name;
  }

  test('two tasks driven at once both finish, taking turns; a stopped one ends with Stopped at its next pause', async () => {
    let t = 0;
    const { drive, close } = slicer({ sliceMs: 0, now: () => (t += 1) });
    try {
      const log = [];
      const seen = [];
      const [a, b] = await Promise.all([drive(counting('a', 5, log)), drive(counting('b', 5, log), { progress: (f) => seen.push(f) })]);
      assert.deepEqual([a, b], ['a', 'b']);
      // neither ran to its end before the other started: they took turns at their pauses
      assert.ok(log.indexOf('b') < log.lastIndexOf('a') && log.indexOf('a') < log.lastIndexOf('b'), log.join(''));
      assert.deepEqual(seen, [0.2, 0.4, 0.6, 0.8, 1]);
      let stop = false;
      const stopping = drive(counting('c', 1000, []), { stopped: () => stop });
      const other = drive(counting('d', 3, []));
      stop = true;
      await assert.rejects(stopping, Stopped);
      assert.equal(await other, 'd');
    } finally {
      close();
    }
  });

  test('a task that is to stop reports no progress: after a slice it pauses, is asked, and ends with Stopped', async () => {
    let t = 0;
    const { drive, close } = slicer({ sliceMs: 2, now: () => (t += 1) });
    try {
      // The slicer cannot tell when a task was marked, only whether it is to stop after a pause. Marked while it
      // computes (its own 10th step sets the mark, inside a slice) and marked before it starts (at 0): no progress
      // report carries the mark.
      for (const at of [10, 0]) {
        let marked = at === 0;
        const seen = [];
        const marking = function* () {
          for (let i = 1; i <= 100; i++) {
            if (i === at) marked = true;
            yield i / 100;
          }
        };
        await assert.rejects(drive(marking(), { progress: (f) => seen.push({ f, marked }), stopped: () => marked }), Stopped);
        assert.deepEqual(seen.filter((s) => s.marked), [], `marked at step ${at}`);
        if (at > 0) assert.ok(seen.length > 0, 'progress was reported before the mark');
      }
    } finally {
      close();
    }
  });
});

describe('the bands the work comes in', () => {
  /** Every fraction a generator yields, and what it returns. */
  function fractions(gen) {
    const out = [];
    let step;
    while (!(step = gen.next()).done) out.push(step.value);
    return { out, value: step.value };
  }

  test('resample, every tone and the PNG writer yield after each band of BAND rows and after the last, shorter one', () => {
    for (const height of [2 * BAND + 5, 2 * BAND, 5]) {
      // the fraction of rows done at the end of each band; the last one is 1
      const want = [];
      for (let y = BAND; y < height; y += BAND) want.push(y / height);
      want.push(1);
      const W = 7;
      const plane = { data: new Uint8Array(W * height).fill(100), width: W, height, stride: 1, channels: /** @type {1} */ (1) };
      const scaled = fractions(resample(plane, { sx: 0, sy: 0, sw: W, sh: height }, W, height));
      assert.deepEqual(scaled.out, want, `resample, ${height} rows`);
      for (const tone of ['dither', 'grey16', 'bw']) {
        assert.deepEqual(fractions(applyTone({ ...scaled.value, data: scaled.value.data.slice() }, tone)).out, want, `${tone}, ${height} rows`);
      }
      const rgb = { data: new Uint8Array(W * height * 3).fill(100), width: W, height, channels: /** @type {3} */ (3) };
      assert.deepEqual(fractions(applyTone(rgb, 'colour')).out, want, `colour, ${height} rows`);
      assert.deepEqual(fractions(encodePng(scaled.value, fflate)).out, want, `PNG, ${height} rows`);
    }
  });
});

describe('resampling', () => {
  test('a flat grey stays flat at any size, scaled down or up', () => {
    const flat = { data: new Uint8Array(50 * 30).fill(77), width: 50, height: 30, stride: 1, channels: /** @type {1} */ (1) };
    for (const [w, h] of [[7, 3], [50, 30], [333, 211]]) {
      const img = run(resample(flat, { sx: 0, sy: 0, sw: 50, sh: 30 }, w, h));
      assert.deepEqual([...new Set(img.data)], [77], `${w}x${h}`);
    }
  });

  test('area average: a checkerboard of 1-pixel squares halves to grey', () => {
    const data = new Uint8Array(64 * 64).map((_, i) => (((i % 64) + Math.floor(i / 64)) % 2 ? 255 : 0));
    const img = run(resample({ data, width: 64, height: 64, stride: 1, channels: 1 }, { sx: 0, sy: 0, sw: 64, sh: 64 }, 32, 32));
    assert.deepEqual([...new Set(img.data)], [128]);
  });

  test('the preview is an area average at the size asked for; the piece is the screen 1:1', () => {
    const device = { pixels: [600, 800], colour: false };
    const img = run(renderScreen(SOURCE, newView(), device, 'dither'));
    const small = run(previewOf(img, 150, 200));
    assert.equal(small.data.length, 150 * 200 * 4);
    // an area average of the grain: greys between the 16 levels appear, the screen's own pixels do not
    assert.ok([...small.data].some((v, i) => i % 4 !== 3 && v % 17 !== 0));
    const piece = pieceOf(img, 96, 96);
    assert.deepEqual([piece.width, piece.height], [96, 96]);
    // its first row is the screen's row at the centre, one pixel to one pixel
    const x0 = Math.round(img.width / 2 - 48);
    const y0 = Math.round(img.height / 2 - 48);
    for (let x = 0; x < 96; x++) assert.equal(piece.data[x * 4], img.data[y0 * img.width + x0 + x]);
  });

  test('the piece takes a size in whole pixels of at least 1 x 1, as prepareSource does, and a point of finite numbers', () => {
    const img = run(renderScreen(SOURCE, newView(), { pixels: [60, 80], colour: false }, 'grey16'));
    for (const [w, h] of [[0, 10], [10, 0], [-1, 10], [10.5, 10], [10, NaN], [Infinity, 10]]) {
      assert.throws(() => pieceOf(img, w, h), { name: 'RangeError', message: `${w} x ${h} is not a size in whole pixels of at least 1 x 1` }, `${w} x ${h}`);
    }
    for (const [fx, fy] of [[NaN, 0.5], [0.5, Infinity], [-Infinity, 0.5]]) {
      assert.throws(() => pieceOf(img, 10, 10, fx, fy), { name: 'RangeError', message: `${fx}, ${fy} is not a point of two finite numbers` }, `${fx}, ${fy}`);
    }
    // a piece larger than the screen is the whole screen; a point past the screen gives the piece at its edge
    const whole = pieceOf(img, 1000, 1000);
    assert.deepEqual([whole.width, whole.height, whole.data.at(-4)], [60, 80, img.data.at(-1)]);
    const corner = pieceOf(img, 1, 1, 5, 5);
    assert.deepEqual([corner.width, corner.height, corner.data[0]], [1, 1, img.data.at(-1)]);
  });
});

describe('the view', () => {
  test('fill covers the screen inside the picture; zoom and moves stay inside it', () => {
    const pic = { width: 400, height: 300 };
    const screen = [1404, 1872];
    const view = Object.freeze(newView());
    const r = sourceRect(pic, screen, view);
    assert.ok(r.sx >= 0 && r.sy >= 0 && r.sx + r.sw <= 400 + 1e-9 && r.sy + r.sh <= 300 + 1e-9);
    assert.ok(Math.abs(r.sw / r.sh - 1404 / 1872) < 1e-9);
    // a move and a zoom give a new view and leave the one they got as it was (frozen here)
    const far = zoomView(moveView(view, pic, screen, 10, 10), 100);
    assert.equal(far.zoom, 6);
    assert.deepEqual(view, newView());
    const z = sourceRect(pic, screen, far);
    assert.ok(z.sx >= -1e-9 && z.sy >= -1e-9 && z.sx + z.sw <= 400 + 1e-9 && z.sy + z.sh <= 300 + 1e-9);
    assert.equal(zoomView(far, 0.0001).zoom, 1);
  });

  test('a move past the edge stops at the edge and does not pile up', () => {
    const pic = { width: 400, height: 300 };
    const screen = [300, 400];
    const edge = moveView(newView(), pic, screen, -5, 0);
    assert.deepEqual(moveView(edge, pic, screen, -5, 0), edge);
    const back = moveView(edge, pic, screen, 0.1, 0);
    assert.ok(back.cx < edge.cx);
  });

  test('a move or a zoom by NaN changes nothing, so the view keeps finite numbers', () => {
    const pic = { width: 400, height: 300 };
    const screen = [300, 400];
    const view = { ...newView(), zoom: 2, cx: 0.4, cy: 0.6 };
    // a drag of 0 pixels over a screen shown at no size is 0 / 0
    assert.deepEqual(moveView(view, pic, screen, 0 / 0, 0 / 0), moveView(view, pic, screen, 0, 0));
    assert.deepEqual(moveView(view, pic, screen, NaN, 0.1), moveView(view, pic, screen, 0, 0.1));
    assert.deepEqual(zoomView(view, NaN), view);
    // an infinite move or zoom is kept at the edge, as before
    assert.deepEqual([moveView(view, pic, screen, Infinity, 0).cx, zoomView(view, Infinity).zoom], [moveView(view, pic, screen, 100, 0).cx, 6]);
  });

  test('a view with a number that is not finite, another fit, or a turned that is not true or false is refused before any work', () => {
    // GREY has more than BAND rows, so a resample before the check would yield a fraction first
    assert.ok(GREY.pixels[1] > BAND);
    const refused = [
      [{ zoom: NaN }, "the view's zoom is not a finite number"],
      [{ zoom: Infinity }, "the view's zoom is not a finite number"],
      [{ cx: NaN }, "the view's cx is not a finite number"],
      [{ cx: undefined }, "the view's cx is not a finite number"],
      [{ cy: -Infinity }, "the view's cy is not a finite number"],
      [{ cy: '0.5' }, "the view's cy is not a finite number"],
      [{ fit: 'cover' }, "the view's fit is neither 'fill' nor 'whole'"],
      [{ turned: 1 }, "the view's turned is neither true nor false"],
    ];
    for (const [change, message] of refused) {
      const view = { ...newView(), ...change };
      for (const steps of [renderScreen(SOURCE, view, GREY, 'grey16'), makePng(SOURCE, view, GREY, 'grey16', fflate)]) {
        assert.throws(() => steps.next(), { name: 'RangeError', message }, Object.entries(change).join(' '));
      }
    }
  });
});

describe('what is read and what is refused', () => {
  const png = (w, h) => pngOf(prepareSource(new Uint8ClampedArray(w * h * 4).fill(255), w, h), newView(), { pixels: [w, h], colour: false }, 'grey16', fflate);

  test('the header gives type and size: PNG, JPEG (turned by its Exif orientation), WebP, GIF', () => {
    assert.deepEqual(pictureInfo(png(30, 40)), { type: 'png', width: 30, height: 40 });
    const jpeg = (orientation) => {
      const exif = [0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
      const app1 = [0xff, 0xe1, 0, exif.length + 2, ...exif];
      const sof = [0xff, 0xc0, 0, 17, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
      return new Uint8Array([0xff, 0xd8, ...app1, ...sof, 0xff, 0xda, 0, 2]);
    };
    assert.deepEqual(pictureInfo(jpeg(1)), { type: 'jpeg', width: 4000, height: 3000 });
    assert.deepEqual(pictureInfo(jpeg(6)), { type: 'jpeg', width: 3000, height: 4000 });
    const webp = new Uint8Array(30);
    webp.set([0x52, 0x49, 0x46, 0x46], 0);
    webp.set([0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 8);
    webp.set([0x1f, 0x03, 0x00, 0xff, 0x01, 0x00], 24); // 800 x 512
    assert.deepEqual(pictureInfo(webp), { type: 'webp', width: 800, height: 512 });
    assert.deepEqual(pictureInfo(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00])), { type: 'gif', width: 320, height: 240 });
    assert.equal(pictureInfo(new TextEncoder().encode('%PDF-1.7 not a picture at all')), null);
  });

  test('a JPEG whose frame header comes after more than HEAD_BYTES of metadata is read whole, not refused', () => {
    // 17 APP2 segments of 64 KB (an ICC profile or a preview can be that large) push the SOF past 1 MB
    const segment = new Uint8Array(4 + 65533);
    segment.set([0xff, 0xe2, 0xff, 0xff]);
    const sof = [0xff, 0xc0, 0, 17, 8, 0x0b, 0xb8, 0x0f, 0xa0, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xda, 0, 2];
    const file = new Uint8Array(2 + 17 * segment.length + sof.length);
    file.set([0xff, 0xd8]);
    for (let k = 0; k < 17; k++) file.set(segment, 2 + k * segment.length);
    file.set(sof, 2 + 17 * segment.length);
    assert.ok(file.length > HEAD_BYTES);
    const head = file.subarray(0, HEAD_BYTES);
    assert.equal(pictureInfo(head), null);
    assert.equal(needsWholeFile(head, file.length), true);
    assert.deepEqual(checkPicture({ size: file.length, bytes: file }), { type: 'jpeg', width: 4000, height: 3000 });
    // not for a file that is no JPEG, one already read whole, one whose size the head has, or one above the limit
    assert.equal(needsWholeFile(new TextEncoder().encode('hello'), 5000), false);
    assert.equal(needsWholeFile(file, file.length), false);
    assert.equal(needsWholeFile(file.subarray(0, 100), file.length), true);
    assert.equal(needsWholeFile(head, LIMITS.maxBytes + 1), false);
  });

  test('refusals: not a picture, larger than 40 MB, longer than 12,000 pixels; one sentence each', () => {
    const refusal = (file) => {
      try {
        checkPicture(file);
        return null;
      } catch (e) {
        assert.ok(e instanceof Refused);
        return e.code;
      }
    };
    assert.equal(refusal({ size: 100, bytes: new TextEncoder().encode('hello') }), 'not-a-picture');
    assert.equal(refusal({ size: LIMITS.maxBytes + 1, bytes: png(10, 10) }), 'too-large');
    assert.equal(refusal({ size: LIMITS.maxBytes, bytes: png(10, 10) }), null);
    const long = png(10, 10);
    new DataView(long.buffer, long.byteOffset).setUint32(16, 12_001);
    assert.equal(refusal({ size: 1000, bytes: long }), 'too-long');
    assert.equal(REFUSALS['too-large'], 'This picture is larger than 40 MB.');
    assert.equal(REFUSALS['not-a-picture'], 'This file is not a picture.');
  });

  test('prepareSource takes a size in whole pixels of at least 1 x 1, checked before the number of bytes', () => {
    // each of these has as many bytes as width x height x 4 says, or a size that no number of bytes can match
    for (const [width, height, bytes] of [[0, 0, 0], [-1, -1, 4], [-2, 3, 0], [0.5, 2, 4], [2, 0.5, 4], [NaN, 1, 0], [Infinity, 1, 4]]) {
      const size = `${width} x ${height}`;
      assert.throws(() => prepareSource(new Uint8ClampedArray(bytes), width, height), { name: 'RangeError', message: `${size} is not a size in whole pixels of at least 1 x 1` }, size);
    }
    assert.throws(() => prepareSource(new Uint8ClampedArray(12), 2, 2), { name: 'RangeError', message: '12 bytes are not 2 x 2 RGBA' });
    const one = prepareSource(new Uint8ClampedArray([255, 255, 255, 255]), 1, 1);
    assert.deepEqual([one.width, one.height, [...one.grey]], [1, 1, [255]]);
  });

  test('the working copy of a large picture has at most 16 million pixels and keeps its shape', () => {
    assert.equal(LIMITS.workPixels, 16_000_000);
    for (const [w, h] of [[12000, 12000], [12000, 3000], [8000, 6000], [4000, 4001]]) {
      const s = workSize({ width: w, height: h });
      assert.ok(s.width * s.height <= LIMITS.workPixels, `${w}x${h}`);
      assert.ok(Math.abs(s.width / s.height - w / h) < 0.002, `${w}x${h}`);
      // never smaller than the largest screen of the device data (3200 on its long side)
      assert.ok(Math.max(s.width, s.height) >= 3200, `${w}x${h}`);
    }
    assert.deepEqual(workSize({ width: 4032, height: 3024 }), { width: 4032, height: 3024 });
    const largest = Math.max(...DATA.models.map((d) => d.pixels[0] * d.pixels[1]));
    assert.ok(largest < LIMITS.workPixels);
  });
});
