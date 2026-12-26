<a href="https://readmarky.com/tools/sleep-screen/">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="https://readmarky.com/tools/sleep-screen/readme/banner-dark.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="https://readmarky.com/tools/sleep-screen/readme/banner-light.png">
    <source media="(prefers-color-scheme: dark)" srcset="https://readmarky.com/tools/sleep-screen/readme/banner-dark.webp">
    <img src="https://readmarky.com/tools/sleep-screen/readme/banner-light.webp" alt="A sleep screen in your e-reader's exact size: a drawn e-reader shows a sample picture, part of it in colour and part in the greys of its screen.">
  </picture>
</a>

# Marky Sleep Screen

Turns a picture into a sleep screen for an e-reader: a PNG with exactly the pixels of its screen, in 16 greys, in
black and white, or in 4,096 colours for a colour screen. It knows the screen sizes of 79 models from Kindle, Kobo,
BOOX, Supernote, PocketBook, tolino and reMarkable, and where each size is stated.

**In the browser:** [readmarky.com/tools/sleep-screen](https://readmarky.com/tools/sleep-screen/). The page runs
this code in your tab. The picture is never uploaded, and there is no account.

**In the terminal,** with Node 22 or newer:

```sh
npx ereader-sleep-screen photo.jpg --device "reMarkable 2"
```

```
Wrote "marky-sleep-1404x1872.png", 1404 x 1872 pixels for the reMarkable 2.
```

npx fetches the package from npm. It has two direct dependencies: [sharp](https://sharp.pixelplumbing.com/) decodes
the picture, and [fflate](https://github.com/101arrowz/fflate) compresses the PNG. To pin a version, add it to the
name: `npx ereader-sleep-screen@1.1.0`.

How the PNG gets onto the device depends on the maker. BOOX, Supernote, PocketBook and tolino describe a setting for
a picture of your own. [`data/devices.json`](data/devices.json) says where that setting is and links the maker's
page, and the page shows both after saving. For Kindle, Kobo and reMarkable the data holds no such note.

## What is checked

- **Every screen size has a source.** Each entry in [`data/devices.json`](data/devices.json) links the page that
  states its pixels. The rules are code ([`src/devices.mjs`](src/devices.mjs)), and a test applies them to the
  published file.
  - For 66 models the source is a page of the maker: a product page, a help page, a manual or the maker's own shop.
  - Amazon publishes no pixel dimensions for its Kindles, and Kobo none for three models it no longer sells, so
    those 13 entries list two or more separate sources each; for 10 of them, one source is a size that an owner read
    from the running device.
- **The same pixels give the same bytes.** From the decoded picture on, every step is arithmetic in this code: no
  canvas scaling, no clock, no random number. The page and the command run the same engine. The tests pin five PNGs by
  hash: four from the engine, one per tone and each with a different view, and one from the command. A change in
  what the engine writes for them fails a test.
- **One state machine.** What the page's worker does when a newer picture, a newer view and a stop arrive in any
  order is a pure function in [`src/tasks.mjs`](src/tasks.mjs) with seven written rules. A test walks every
  sequence of eight events that change the worker's state, chosen in each state from a fixed set, more than 200,000
  sequences, and compares every step with the rules, which the test writes out a second time.
- **No network.** The engine, the command and the worker make no network request.

## The command

```sh
# a model by its id, by its name, or by words that match exactly one model
npx ereader-sleep-screen photo.jpg --device kindle-paperwhite-2024
npx ereader-sleep-screen photo.jpg -d "remarkable paper pro" --tone colour

# the models, all of them or those that match the words, as text or as JSON
npx ereader-sleep-screen --list remarkable
npx ereader-sleep-screen --list --json

# a screen that is not in the list
npx ereader-sleep-screen photo.jpg --size 1200x1600
```

`--list remarkable` prints:

```
remarkable-paper-pro       reMarkable Paper Pro       1620x2160  colour
remarkable-paper-pro-move  reMarkable Paper Pro Move  954x1696   colour
remarkable-paper-pure      reMarkable Paper Pure      1404x1872
remarkable-2               reMarkable 2               1404x1872
remarkable-1               reMarkable 1               1404x1872
```

`--help` prints:

```
Usage:
  ereader-sleep-screen <picture> --device <id|words> [options]
  ereader-sleep-screen <picture> --size <W>x<H> [--colour-screen] [options]
  ereader-sleep-screen --list [words...] [--json]
  ereader-sleep-screen --help
  ereader-sleep-screen --version

Makes a sleep screen: a PNG of the picture with exactly the pixels of an
e-reader's screen, in one of the tones below. The picture is a JPEG, PNG, WebP,
GIF or AVIF file of at most 40 MB and 12,000 pixels on its longest side.

Options:
  -d, --device <id|words>  a model's id from --list, its name, or words that
                           match exactly one model
      --size <W>x<H>       a screen that is not in the list: its pixels in
                           portrait, 200 to 4000 on each side
      --colour-screen      with --size: the screen shows colour
  -t, --tone <tone>        one of the tones below; default dither
      --fit <fill|whole>   fill the screen (default) or show the whole picture,
                           on white
      --zoom <n>           1 to 6, default 1
      --at <x,y>           the centre of the crop as fractions of the picture
                           from 0 to 1, default 0.5,0.5; 0,0 is the top left
                           corner and 1,1 the bottom right
      --turn               landscape
  -o, --out <file>         default: marky-sleep-<W>x<H>.png in the current
                           folder, named by the size of the PNG (--turn swaps W
                           and H); - writes the PNG to stdout
      --force              replace an existing file: the PNG is written to a
                           file beside it, which is then renamed over it
      --list               the models: id, name, pixels in portrait, and colour
                           where the screen shows it
      --json               with --list: the models as JSON
      --help               this text
      --version            the version

Tones:
  dither  Dithered: 16 greys with a fine grain, so skies and skin keep their
          soft steps.
  grey16  Plain: 16 greys without grain; a sky can show bands.
  bw      Black and white: Two tones, like a print.
  colour  Colour: 4,096 colours, with a fine grain, for a colour screen.

It is an error in the arguments when the words match no model, or several where
one is needed. Every error is one sentence on stderr.
Exit codes: 0 done, 1 the work failed, 2 an error in the arguments.
```

An existing file is never overwritten without `--force`. With `--force` the file holds either its old bytes or all
of the new ones, because the PNG is written to `<file>.<pid>.part` beside it, synced to the disk and then renamed
over it. A folder at the name, or a symbolic link to one, is never replaced.

## The data

[`data/devices.json`](data/devices.json) is one JSON object.

| Field | What it holds |
|---|---|
| `format` | The version of this layout. |
| `date` | The latest day on which a source of the data was fetched. |
| `about` | The description of the fields, in the file itself. |
| `default` | The `id` of the model the page starts with. |
| `makers` | The seven makers, each with `id`, `name` and `way`. |
| `models` | The 79 models, one entry each. |

`way` says where the maker's software has the setting for a picture of your own (`text`, in the words of this data)
and links the maker's page that describes it (`source`). It is `null` for a maker that describes no such setting.

An entry of `models`:

```json
{
  "id": "kobo-libra-colour",
  "maker": "kobo",
  "name": "Kobo Libra Colour",
  "short": "Libra Colour",
  "pixels": [1264, 1680],
  "ppi": 300,
  "colour": true,
  "source": "https://ereader.kobo.com/en-us/products/kobo-libra-colour",
  "source_type": "maker product page",
  "origin": {"pixels": "maker", "ppi": "maker"},
  "covers": ["Kobo Libra Colour"]
}
```

| Field | What it holds |
|---|---|
| `id` | The entry's key. The command takes it as `--device`. |
| `maker` | The `id` of its maker in `makers`. |
| `name` | The model's name. |
| `short` | The name without the maker, where the rest still names the model; otherwise the same as `name`. |
| `pixels` | Width and height in portrait: the full panel. Where the maker states a lower resolution for colour, this is the one for black and white. |
| `ppi` | Pixels per inch at that resolution. |
| `colour` | `true` if the maker says that the screen shows colour. |
| `source` | The page that states the pixels. On a third-party entry it is the first of `sources`. |
| `source_type` | The kind of page that is, in free text, or exactly `third-party` if no page of the maker states the pixels. |
| `origin` | Where `pixels` and `ppi` come from: `maker`, `third-party`, or for the ppi `calculated` from the pixels and the diagonal the maker states. |
| `sources` | Only on a third-party entry: two or more separate sources, each with its `url`. `how` with the value `"read from the device"` marks a size that an owner read on the running device, from a log or a screenshot. |
| `source_note` | Only where there is something to say: which list states a different size, or that a size was carried over from another edition. |
| `ppi_source` | Only on an entry whose pixels are third-party and whose ppi is the maker's: the maker's page that states the ppi. |
| `maker_way` | `false` on a model that its maker's `way` does not apply to: an E Ink monitor, or a model whose manual describes no such setting. Absent otherwise. |
| `covers` | The models and editions that one entry stands for, named as on the pages they were read from. |

A shorter list with the id, the maker, the model, the width and the height of each entry is served as JSON at
[readmarky.com/tools/sleep-screen/screens.json](https://readmarky.com/tools/sleep-screen/screens.json).

## The engine

1. **Crop.** The view (fill the screen or show the whole picture, zoom, position, landscape) picks the part of the
   picture that lands on the screen (`src/geometry.mjs`).
2. **Scale.** Each screen pixel is the area average of the picture pixels it covers; enlarging is bilinear. This is
   done in code, not by a canvas, so every browser gives the same result (`src/resample.mjs`).
3. **Tone** (`src/tone.mjs`). A grey is the Rec. 709 luma of the sRGB values as stored: gamma-encoded, not linear
   light.
   - `dither`: 16 greys with Floyd–Steinberg error diffusion.
   - `grey16`: the same 16 greys, rounded.
   - `bw`: black and white with the same error diffusion.
   - `colour`: 16 levels per channel (4,096 colours) with the same error diffusion, for a colour screen.
4. **PNG.** IHDR, IDAT and IEND only: 8 bits, grey or RGB, deflate from fflate at a fixed level (`src/png.mjs`). The
   stream is inflated once and compared with the rows before it is written; where it does not inflate, the rows are
   deflated again in one step. That check needs fflate's `zlibSync` and `unzlibSync`; with `Zlib` alone it is left out.

Scale, Tone and PNG are generators. They yield the fraction done after each band of 64 rows and after the last,
shorter one, so a caller can report progress and stop between bands.

Decoding is not part of the engine. It takes opaque RGBA: the page's worker decodes with `createImageBitmap`, the
command with sharp, and both lay transparency on white first. From the decoded pixels on, the bytes are the same for
the same input and the same version of fflate, which `package.json` pins.

```js
import { Zlib, unzlibSync, zlibSync } from 'fflate';
import { prepareSource, newView, pngOf } from './src/index.mjs';
import data from './data/devices.json' with { type: 'json' };

// rgba: the decoded picture as opaque RGBA, 4 bytes per pixel
const source = prepareSource(rgba, width, height);
const device = data.models.find((d) => d.id === 'kobo-libra-colour');
// a Uint8Array: a PNG of 1264 x 1680 pixels
const png = pngOf(source, newView(), device, 'colour', { Zlib, zlibSync, unzlibSync });
```

As a dependency (`npm install ereader-sleep-screen`), the package exports the engine (`ereader-sleep-screen`), the
model search (`/find`), the rules of the data (`/devices`) and the data (`/data/devices.json`). Each of the four
comes with its types, for TypeScript 5.7 or newer and without `allowJs`. The import of the data with `type: 'json'`
needs a `module` setting that knows import attributes, such as `nodenext` or `esnext`.

The page and the command take files up to 40 MB (40 × 1024 × 1024 bytes) and 12,000 pixels on the longest side, and
both work on a copy of at most 16 million pixels (`src/limits.mjs`).

## The worker

`browser/worker.mjs` is the web worker the page runs the engine in. It keeps one state and changes it only through
`step(state, event)` in `src/tasks.mjs`, which returns the next state and the commands to carry out: start a task,
post an answer, drop one. A task that is to stop is marked, and it stops at its next pause without reporting further
progress. The pauses come from the slicer (`src/slices.mjs`), whose own state is the queue of pauses waiting for
their turn; it keeps nothing about tasks. The rules, in short:

1. One picture is open at a time. A new one replaces it and marks the renders and PNGs still running on the one
   before.
2. A newer open marks an open still running: the picture asked for last stays.
3. A newer render marks a render still running: only the latest view matters.
4. A stop from the page marks its task.
5. A marked task replies with `stopped`, whatever it had made by then, and the screen pixels it offers are not kept.
6. A render or a PNG without an open picture, an unknown kind of task, an id that is not a safe integer and an id
   still in use are answered with an error and start nothing.
7. The screen pixels that a render or a PNG makes are kept for the open picture, so a later render or PNG of the
   same view, screen and tone does not make them again.

## Where things are

| Path | What |
|---|---|
| `cli/` | The command: arguments (`args.mjs`, pure), decoding (`decode.mjs`), files (`files.mjs`), the run (`main.mjs`), the executable (`bin.mjs`) |
| `src/` | The engine: picture header, view geometry, resampling, tones, PNG writer; the model search; the rules of the data; the worker's state machine |
| `types/` | The type declarations of `src/`, written by TypeScript from the JSDoc types (`npm run types`) |
| `browser/worker.mjs` | The web worker of the page, with fflate's browser build in `browser/vendor/` |
| `data/devices.json` | The screen sizes, one entry per model, with where each figure comes from; its types are `data/devices.d.mts` |
| `tests/` | `node:test` suites for the engine, the picture header, the state machine, the command, the search, the data, the package files, the types and this README |

## Tests

```sh
npm ci
npm test
npm run typecheck
```

The tests run on Node's own test runner. `src/`, `cli/` and `browser/worker.mjs` are plain JavaScript modules with
JSDoc types, checked by TypeScript in strict mode. The engine and the worker are checked a second time without
Node's types (`tsconfig.browser.json`), so neither can use a Node API unnoticed. `tests/types.test.mjs` packs the
package and compiles a small TypeScript project against it (`tests/consumer/use.mts`). A workflow runs the tests and the
type check on every push and pull request (`.github/workflows/test.yml`).

## A missing or wrong model

Open an issue with the maker's page that states the screen's pixels; the issue form asks for what an entry needs. If
no page of the maker states them, an entry needs two separate sources, and one of them can be a size read from the
running device.

This repository is an export. The code and the data are written in the source of readmarky.com and exported from
there, so a change reaches the page and this repository together. An issue is the shortest way to a fix; a pull
request is read, and its change is applied in that source by hand.

## Licence

- Code: MIT, see `LICENSE`.
- Data (`data/`): CC BY 4.0, see `data/LICENSE.md`. Credit it as "Screen sizes from Marky Sleep Screen,
  https://readmarky.com/tools/sleep-screen/ (CC BY 4.0)".
- fflate (MIT) in `browser/vendor/`: see `THIRD_PARTY_NOTICES.md`.

## Marky

Marky Sleep Screen is a free tool from [Marky](https://readmarky.com/), an app that sends articles and PDFs to an
e-ink tablet and brings back what you highlight as whole sentences, each with its source. Marky supports reMarkable
first and is in private testing.
