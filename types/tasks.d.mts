/**
 * The state after an event, and what the worker has to do.
 * @param {State} state
 * @param {Event} event
 * @returns {Step}
 */
export function step(state: State, event: Event): Step;
/**
 * What a render's result depends on besides the picture, as one string: every value renderScreen reads, which are the
 * view, the screen's pixels, whether the device has a colour screen, and the tone. No pixel depends on the colour
 * screen, but renderScreen reads it to refuse the tone Colour on a screen without one, and the worker looks for kept
 * pixels before it renders: without it in the key, pixels kept for a colour screen would answer a request that the
 * render refuses. Each value must be a finite number, true or false, or text, so that JSON writes each as itself (it
 * writes NaN and Infinity alike as null; -0 it writes as 0, which gives the same pixels); any other value throws a
 * RangeError, so that two requests with different results never share a key.
 * @param {import('./geometry.mjs').View} view
 * @param { { pixels: number[], colour: boolean } } device
 * @param {string} tone
 */
export function screenKey(view: import("./geometry.mjs").View, device: {
    pixels: number[];
    colour: boolean;
}, tone: string): string;
/**
 * @typedef {'open' | 'render' | 'png'} Kind
 * @typedef {object} Picture an open picture. The machine never reads it and tells pictures apart by identity: every
 *   open brings a new object.
 * @typedef { { readonly id: number, readonly kind: Kind, readonly marked: boolean } } Task marked: to stop, by rule
 *   1, 2, 3 or 4
 * @typedef { { readonly type: string, readonly [field: string]: unknown } } Answer what the page gets for a task,
 *   without its id
 * @typedef { { readonly key: string, readonly image: unknown } } Kept a screen's pixels with their key
 * @typedef { { readonly picture: Picture | null, readonly screen: Kept | null, readonly tasks: readonly Task[] } } State
 *   picture: the open picture, null before the first; screen: the screen's pixels kept for it; tasks: the ones
 *   running, in the order they were asked for
 * @typedef { { type: 'asked', id: number, kind: string, request: unknown } } Asked the page asks for a task
 * @typedef { { type: 'stop', of: number } } Stop the page stops the task `of`
 * @typedef { { type: 'screen', id: number, picture: Picture, key: string, image: unknown } } Screen the task `id` made
 *   a screen's pixels of `picture` under `key` and offers them to be kept
 * @typedef { { type: 'ended', id: number, answer: Answer, picture?: Picture } } Ended a task ended; an open that
 *   ended with the answer 'opened' brings its picture
 * @typedef {Asked | Stop | Screen | Ended} Event
 * @typedef { { do: 'start', id: number, kind: Kind, request: unknown, picture: Picture | null } } Start run the task;
 *   picture is the one a render or PNG works on
 * @typedef { { do: 'post', id: number, answer: Answer } } Post send the answer to the page
 * @typedef { { do: 'drop', answer: Answer } } Drop the answer is not sent: free what it holds
 * @typedef {Start | Post | Drop} Command
 * @typedef { { state: State, commands: Command[] } } Step
 */
/** The kinds of task the worker runs. */
export const KINDS: readonly ["open", "render", "png"];
/** Nothing open, nothing running. */
export const START: State;
export function mustStop(state: State, id: number): boolean;
export function keptScreen(state: State, picture: Picture | null, key: string): unknown;
export type Kind = "open" | "render" | "png";
/**
 * an open picture. The machine never reads it and tells pictures apart by identity: every
 *  open brings a new object.
 */
export type Picture = object;
/**
 * marked: to stop, by rule
 *  1, 2, 3 or 4
 */
export type Task = {
    readonly id: number;
    readonly kind: Kind;
    readonly marked: boolean;
};
/**
 * what the page gets for a task,
 *  without its id
 */
export type Answer = {
    readonly type: string;
    readonly [field: string]: unknown;
};
/**
 * a screen's pixels with their key
 */
export type Kept = {
    readonly key: string;
    readonly image: unknown;
};
/**
 * picture: the open picture, null before the first; screen: the screen's pixels kept for it; tasks: the ones
 * running, in the order they were asked for
 */
export type State = {
    readonly picture: Picture | null;
    readonly screen: Kept | null;
    readonly tasks: readonly Task[];
};
/**
 * the page asks for a task
 */
export type Asked = {
    type: "asked";
    id: number;
    kind: string;
    request: unknown;
};
/**
 * the page stops the task `of`
 */
export type Stop = {
    type: "stop";
    of: number;
};
/**
 * the task `id` made
 *  a screen's pixels of `picture` under `key` and offers them to be kept
 */
export type Screen = {
    type: "screen";
    id: number;
    picture: Picture;
    key: string;
    image: unknown;
};
/**
 * a task ended; an open that
 *  ended with the answer 'opened' brings its picture
 */
export type Ended = {
    type: "ended";
    id: number;
    answer: Answer;
    picture?: Picture;
};
export type Event = Asked | Stop | Screen | Ended;
/**
 * run the task;
 * picture is the one a render or PNG works on
 */
export type Start = {
    do: "start";
    id: number;
    kind: Kind;
    request: unknown;
    picture: Picture | null;
};
/**
 * send the answer to the page
 */
export type Post = {
    do: "post";
    id: number;
    answer: Answer;
};
/**
 * the answer is not sent: free what it holds
 */
export type Drop = {
    do: "drop";
    answer: Answer;
};
export type Command = Start | Post | Drop;
export type Step = {
    state: State;
    commands: Command[];
};
