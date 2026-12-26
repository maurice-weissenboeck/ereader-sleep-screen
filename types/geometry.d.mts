/**
 * The part of the picture that lands on the screen, in picture pixels (fractions allowed). 'fill' covers the screen
 * and cuts the rest; 'whole' shows the whole picture at zoom 1 and leaves the rest of the screen white (the rectangle
 * then reaches past the picture). Zoom shrinks the part around the centre (cx, cy, fractions of the picture), which
 * is kept so far inside that the part never leaves the picture where the picture is larger than it.
 * @param { { width: number, height: number } } pic
 * @param {number[]} screen [width, height] from screenOf
 * @param {View} view
 */
export function sourceRect(pic: {
    width: number;
    height: number;
}, screen: number[], view: View): {
    sx: number;
    sy: number;
    sw: number;
    sh: number;
};
/**
 * The view after moving the picture under the screen by (dx, dy) in units of the screen as shown (a drag of a whole
 * screen's width is dx = 1). The centre stays where sourceRect can use it, so a move past the edge does not pile up.
 * A move by NaN is no move: the page divides a drag by the width and height the screen is shown at, which is 0 / 0
 * for a pointer that has not moved over a screen shown at no size, and clamping would keep NaN in the view.
 * @param {View} view not changed
 * @param { { width: number, height: number } } pic
 * @param {number[]} screen [width, height] from screenOf
 * @param {number} dx
 * @param {number} dy
 * @returns {View}
 */
export function moveView(view: View, pic: {
    width: number;
    height: number;
}, screen: number[], dx: number, dy: number): View;
export const ZOOM: Readonly<{
    min: 1;
    max: 6;
}>;
export function newView(): View;
export function screenOf(device: {
    pixels: number[];
}, view: {
    turned: boolean;
}): number[];
export function zoomView(view: View, factor: number): View;
export function fileName(screen: number[]): string;
export type View = {
    zoom: number;
    cx: number;
    cy: number;
    fit: "fill" | "whole";
    turned: boolean;
};
