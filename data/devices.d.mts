// The types of data/devices.json, which README.md explains field by field ("The data"). Written by hand, because JSON
// carries no types of its own; tests/types.test.mjs compiles the whole file against them, so a field that is missing
// here or a value of another kind fails there.

/** One maker and where its software has the setting for a picture of your own. */
export interface DeviceMaker {
  id: string;
  name: string;
  /** null: the maker describes no such setting */
  way: { text: string; source: string } | null;
}

/** A separate source of a third-party size. */
export interface DeviceSource {
  url: string;
  /** set when an owner read the size on the running device, from a log or a screenshot */
  how?: 'read from the device';
}

/** One model, or several that share a screen (`covers`). */
export interface DeviceModel {
  id: string;
  /** the id of its maker in `makers` */
  maker: string;
  name: string;
  /** the name without the maker, where the rest still names the model */
  short: string;
  /** width and height in portrait: the full panel, for black and white where colour is lower */
  pixels: [width: number, height: number];
  ppi: number;
  /** the maker says that the screen shows colour */
  colour: boolean;
  /** false: the maker's `way` does not apply to this model; absent otherwise */
  maker_way?: false;
  /** the page that states the pixels */
  source: string;
  /** the kind of page, in free text, or 'third-party' when no page of the maker states the pixels */
  source_type: string;
  origin: { pixels: 'maker' | 'third-party'; ppi: 'maker' | 'calculated' | 'third-party' };
  /** the maker's page that states the ppi, on an entry whose pixels are third-party */
  ppi_source?: string;
  /** only on a third-party entry: two or more */
  sources?: DeviceSource[];
  source_note?: string;
  /** the models and editions this entry stands for */
  covers: string[];
}

export interface DeviceData {
  /** the version of this layout */
  format: 1;
  /** the latest day on which a source was fetched, YYYY-MM-DD */
  date: string;
  about: string;
  /** the id of the model the page starts with */
  default: string;
  makers: DeviceMaker[];
  models: DeviceModel[];
}

declare const data: DeviceData;
export default data;
