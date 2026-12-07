// The worker's tasks as one state machine: which picture is open, which tasks run and which of them are to stop.
// The worker (browser/worker.mjs) keeps a single state and changes it only through step(): every message from the
// page, every screen's pixels a task offers and every end of a task is an event, and step(state, event) gives the
// next state and the commands the worker carries out (start a task, post an answer, drop one). Pure: no worker API,
// no clock, no promise. The same events in the same order give the same states and the same answers. A state is
// frozen, with everything in it that belongs to the machine: nothing but step() makes another one.
// tests/tasks.test.mjs shows each rule by examples, then walks many orders of events and compares every step with the
// rules written out a second time; which events and orders, it says there.
//
// The rules:
//   1. One picture is open at a time. An open that ends with a picture replaces it, forgets the screen's pixels kept
//      for the one before, and marks every render and PNG still running on the one before. An open that ends any
//      other way leaves the picture before as it was.
//   2. A newer open marks an open still running: the picture asked for last is the one that stays.
//   3. A newer render marks a render still running: only the latest view matters.
//   4. A Stop from the page marks its task. A Stop for a task that has ended changes nothing.
//   5. A marked task ends with the answer 'stopped', whatever it had made by then: the answer it ended with is not
//      sent but handed back to be freed. The screen's pixels it offers while it is marked are not kept; pixels it
//      offered before it was marked are not forgotten because of the mark.
//   6. A render or a PNG without an open picture, a kind this worker does not know, an id that is not a safe integer
//      (Number.isSafeInteger: an integer from -(2^53 - 1) to 2^53 - 1) and an id still in use are answered with an
//      error and start nothing.
//   7. The screen's pixels that a render or a PNG offers are kept with their key (screenKey), in place of any kept
//      before, so that a render or a PNG that starts later with the same key takes them (keptScreen) instead of
//      making them again. They are kept only from a task that is not marked (rule 5) and only when they are of the
//      open picture. A render or a PNG that is not marked was started on the open picture (rule 1 marks the others),
//      so pixels of another picture come from it only when the worker is broken; they are not kept either.
//
// Events of the kinds 'asked' and 'stop' come from the page, so step() takes every value they can carry: one it
// cannot use gets an error answer or changes nothing. Events of the kinds 'screen' and 'ended' come from the worker
// itself. These are faults in the worker, and step() throws for them: a screen or an end from a task that does not
// run, a screen from an open, an end as 'opened' from a task that is not an open or without a picture. Pixels of a
// picture that is not open, from a task that is not marked, also come only from a broken worker; step() does not keep
// them (rule 7) and does not throw.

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
export const KINDS = Object.freeze(/** @type {const} */ (['open', 'render', 'png']));

/**
 * A state, frozen.
 * @param {Picture | null} picture
 * @param {Kept | null} screen
 * @param {readonly Task[]} tasks
 * @returns {State}
 */
const stateOf = (picture, screen, tasks) => Object.freeze({ picture, screen, tasks: Object.freeze(tasks) });

/** Nothing open, nothing running. */
export const START = stateOf(null, null, []);

/**
 * `tasks` with every task that `which` picks marked.
 * @param {readonly Task[]} tasks
 * @param {(task: Task) => boolean} which
 * @returns {Task[]}
 */
const marking = (tasks, which) => tasks.map((task) => (!task.marked && which(task) ? Object.freeze({ ...task, marked: true }) : task));

/** @param {State} state @param {Asked} event @returns {Step} */
function asked(state, { id, kind, request }) {
  // rule 6
  /** @type {(message: string) => Step} */
  const error = (message) => ({ state, commands: [{ do: 'post', id, answer: { type: 'error', message } }] });
  if (!Number.isSafeInteger(id)) return error('task id is not a safe integer');
  if (state.tasks.some((task) => task.id === id)) return error('task id still in use');
  const known = KINDS.find((k) => k === kind);
  if (known === undefined) return error('unknown task');
  if (known !== 'open' && state.picture === null) return error('no picture');
  // rules 2 and 3: a PNG marks nothing, several may run
  const tasks = [...marking(state.tasks, (task) => known !== 'png' && task.kind === known), Object.freeze({ id, kind: known, marked: false })];
  return { state: stateOf(state.picture, state.screen, tasks), commands: [{ do: 'start', id, kind: known, request, picture: state.picture }] };
}

/** @param {State} state @param {Stop} event @returns {Step} */
function stop(state, { of }) {
  // rule 4
  const task = state.tasks.find((t) => t.id === of);
  if (task === undefined || task.marked) return { state, commands: [] };
  return { state: stateOf(state.picture, state.screen, marking(state.tasks, (t) => t === task)), commands: [] };
}

/** @param {State} state @param {Screen} event @returns {Step} */
function screen(state, { id, picture, key, image }) {
  const task = state.tasks.find((t) => t.id === id);
  if (task === undefined) throw new RangeError(`task ${id} offered a screen but was not running`);
  if (task.kind === 'open') throw new RangeError(`task ${id} offered a screen, which only a render or a PNG can`);
  // rule 5: pixels offered by a marked task are not kept
  if (task.marked) return { state, commands: [] };
  // rule 7: pixels of a picture that is not the open one are not kept
  if (picture !== state.picture) return { state, commands: [] };
  return { state: stateOf(state.picture, Object.freeze({ key, image }), state.tasks), commands: [] };
}

/** @param {State} state @param {Ended} event @returns {Step} */
function ended(state, { id, answer, picture }) {
  const task = state.tasks.find((t) => t.id === id);
  if (task === undefined) throw new RangeError(`task ${id} ended but was not running`);
  const brought = answer.type === 'opened' ? picture : undefined;
  if (answer.type === 'opened' && (task.kind !== 'open' || !brought)) throw new RangeError(`task ${id} ended as opened, which only an open with a picture can`);
  const tasks = state.tasks.filter((t) => t !== task);
  // rule 5
  if (task.marked) return { state: stateOf(state.picture, state.screen, tasks), commands: [{ do: 'drop', answer }, { do: 'post', id, answer: { type: 'stopped' } }] };
  // rule 1
  if (brought) return { state: stateOf(brought, null, marking(tasks, (other) => other.kind !== 'open')), commands: [{ do: 'post', id, answer }] };
  return { state: stateOf(state.picture, state.screen, tasks), commands: [{ do: 'post', id, answer }] };
}

/**
 * The state after an event, and what the worker has to do.
 * @param {State} state
 * @param {Event} event
 * @returns {Step}
 */
export function step(state, event) {
  switch (event.type) {
    case 'asked':
      return asked(state, event);
    case 'stop':
      return stop(state, event);
    case 'screen':
      return screen(state, event);
    case 'ended':
      return ended(state, event);
    default:
      throw new RangeError(`not an event: ${/** @type {any} */ (event)?.type}`);
  }
}

/**
 * Whether a task is to stop at its next pause: it is marked, or it does not run.
 * @param {State} state
 * @param {number} id
 */
export const mustStop = (state, id) => state.tasks.find((task) => task.id === id)?.marked ?? true;

/**
 * The screen's pixels kept for `picture` under `key`, or null (rule 7).
 * @param {State} state
 * @param {Picture | null} picture
 * @param {string} key
 */
export const keptScreen = (state, picture, key) => (picture === state.picture && state.screen?.key === key ? state.screen.image : null);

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
export function screenKey(view, device, tone) {
  const parts = { zoom: view.zoom, cx: view.cx, cy: view.cy, fit: view.fit, turned: view.turned, width: device.pixels[0], height: device.pixels[1], colour: device.colour, tone };
  for (const [name, value] of Object.entries(parts)) {
    if (typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)) {
      throw new RangeError(`the ${name} of a screen's key is not a finite number, true or false, or text`);
    }
  }
  return JSON.stringify(Object.values(parts));
}
