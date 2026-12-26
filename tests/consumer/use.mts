// A small TypeScript project that uses the package as a dependency: every entry of "exports", with the types the
// package ships. tests/types.test.mjs packs the package, installs the tarball beside this file and compiles it,
// without allowJs. The lines marked @ts-expect-error must be errors: they show that the types are read and that the
// package is not seen as `any`.

import { Zlib, unzlibSync, zlibSync } from 'fflate';

import { TONES, isTone, newView, pngOf, prepareSource, run, renderScreen, type Device, type Source } from 'ereader-sleep-screen';
import { deviceProblems, makersLine } from 'ereader-sleep-screen/devices';
import { findModels, matchingModels, type Row } from 'ereader-sleep-screen/find';
import data, { type DeviceModel } from 'ereader-sleep-screen/data/devices.json' with { type: 'json' };

// the data, and the search in it
const rows: Row[] = findModels('kobo libra', data).rows;
const model: DeviceModel | undefined = matchingModels('kobo libra colour', data).models[0];
const problems: string[] = deviceProblems(data);
const makers: string = makersLine(data);
if (model === undefined) throw new Error('no such model');
const [width, height] = model.pixels;
const sum: number = width + height;

// the engine: a model of the data is a device, and fflate is passed in as npm has it
const device: Device = model;
const source: Source = prepareSource(new Uint8ClampedArray(4 * 8 * 8), 8, 8);
const png: Uint8Array = pngOf(source, newView(), device, 'dither', { Zlib, zlibSync, unzlibSync });
const channels: 1 | 3 = run(renderScreen(source, newView(), device, 'bw')).channels;
const asked: string = TONES[0].id;
if (isTone(asked)) pngOf(source, newView(), device, asked, { Zlib, zlibSync, unzlibSync });
// the call as the README of version 1.0.0 showed it
const unchecked: Uint8Array = pngOf(source, newView(), device, 'grey16', { Zlib });

// @ts-expect-error a tone that does not exist
pngOf(source, newView(), device, 'sepia', { Zlib, zlibSync, unzlibSync });
// @ts-expect-error a picture is bytes, not a path
prepareSource('photo.jpg', 8, 8);
// @ts-expect-error the data has no such field
data.models[0].weight;
// @ts-expect-error a maker may have no way
data.makers[0].way.text;

export const used = { rows, problems, makers, sum, png, unchecked, channels };
