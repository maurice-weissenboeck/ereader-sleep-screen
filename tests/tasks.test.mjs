// The state machine of the worker's tasks (src/tasks.mjs): each rule by examples, then a walk over orders of events
// (which ones, the walk says below), each step compared with the rules written out a second time. No worker, no
// clock: the machine is pure, so the walk reaches orders a browser meets only by lucky timing, and orders today's
// worker never sends. Run: npm test.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { KINDS, START, step, mustStop, keptScreen, screenKey } from '../src/tasks.mjs';
import { newView } from '../src/geometry.mjs';
import { prepareSource, renderScreen } from '../src/index.mjs';

/** Feeds the events one after the other; gives the last state and every command in order. */
function feed(events, from = START) {
  let state = from;
  const commands = [];
  for (const event of events) {
    const next = step(state, event);
    state = next.state;
    commands.push(...next.commands);
  }
  return { state, commands };
}

const ask = (id, kind, request = {}) => ({ type: 'asked', id, kind, request });
const end = (id, type, more = {}) => ({ type: 'ended', id, answer: { type }, ...more });
const offer = (id, picture, key, image) => ({ type: 'screen', id, picture, key, image });
const posts = (commands) => commands.filter((c) => c.do === 'post').map((c) => [c.id, c.answer.type]);
const error = (id, message) => [{ do: 'post', id, answer: { type: 'error', message } }];

const LAKE = { name: 'lake' };
const FOX = { name: 'fox' };
/** A state with the picture LAKE open and nothing running. */
const OPEN = feed([ask(1, 'open'), end(1, 'opened', { picture: LAKE })]).state;

describe('the rules of the worker’s tasks', () => {
  test('at the start nothing is open and nothing runs', () => {
    assert.equal(START.picture, null);
    assert.equal(START.screen, null);
    assert.deepEqual(START.tasks, []);
    assert.deepEqual(KINDS, ['open', 'render', 'png']);
  });

  test('a state is frozen, with its tasks and the pixels it keeps', () => {
    const state = feed([ask(2, 'render'), offer(2, LAKE, 'k', {})], OPEN).state;
    for (const part of [START, START.tasks, state, state.tasks, state.tasks[0], state.screen]) assert.ok(Object.isFrozen(part));
    assert.throws(() => START.tasks.push({ id: 1, kind: 'open', marked: false }), TypeError);
    assert.throws(() => { state.tasks[0].marked = true; }, TypeError);
    assert.throws(() => { state.picture = FOX; }, TypeError);
  });

  test('a task asked for is started with its request and the open picture, and answered once at its end', () => {
    const request = { blob: 'bytes' };
    const first = step(START, ask(1, 'open', request));
    assert.deepEqual(first.commands, [{ do: 'start', id: 1, kind: 'open', request, picture: null }]);
    assert.deepEqual(first.state.tasks, [{ id: 1, kind: 'open', marked: false }]);
    const opened = step(first.state, end(1, 'opened', { picture: LAKE }));
    assert.deepEqual(opened.commands, [{ do: 'post', id: 1, answer: { type: 'opened' } }]);
    assert.equal(opened.state.picture, LAKE);
    assert.deepEqual(opened.state.tasks, []);
    const render = step(opened.state, ask(2, 'render'));
    assert.equal(render.commands[0].picture, LAKE);
  });

  test('rule 1: an open that ends with a picture replaces the one before and marks the renders and PNGs on it', () => {
    const { state, commands } = feed([ask(2, 'render'), ask(3, 'png'), ask(4, 'open'), end(4, 'opened', { picture: FOX })], OPEN);
    assert.equal(state.picture, FOX);
    assert.equal(mustStop(state, 2), true);
    assert.equal(mustStop(state, 3), true);
    assert.deepEqual(posts(commands), [[4, 'opened']]);
    // what they made for the picture before is dropped, the page hears 'stopped'
    const after = feed([end(2, 'rendered'), end(3, 'png')], state);
    assert.deepEqual(posts(after.commands), [[2, 'stopped'], [3, 'stopped']]);
    assert.equal(after.state.picture, FOX);
  });

  test('rule 1: an open that is refused, fails or is stopped leaves the picture before, its tasks and its pixels', () => {
    for (const how of ['refused', 'error', 'stopped']) {
      const { state, commands } = feed([ask(2, 'render'), offer(2, LAKE, 'k', 'pixels'), ask(3, 'open'), end(3, how)], OPEN);
      assert.equal(state.picture, LAKE, how);
      assert.equal(mustStop(state, 2), false, how);
      assert.equal(keptScreen(state, LAKE, 'k'), 'pixels', how);
      assert.deepEqual(posts(commands), [[3, how]], how);
    }
  });

  test('rule 2: a newer open marks an open still running, so the picture asked for last stays', () => {
    const asked = feed([ask(1, 'open'), ask(2, 'open')]).state;
    assert.deepEqual([mustStop(asked, 1), mustStop(asked, 2)], [true, false]);
    // whichever of the two ends first
    for (const order of [[2, 1], [1, 2]]) {
      const { state, commands } = feed(order.map((id) => end(id, 'opened', { picture: id === 1 ? LAKE : FOX })), asked);
      assert.equal(state.picture, FOX, `${order}`);
      assert.deepEqual(posts(commands).sort(), [[1, 'stopped'], [2, 'opened']], `${order}`);
      // the picture the older open brought is handed back to be freed
      assert.deepEqual(commands.filter((c) => c.do === 'drop').map((c) => c.answer.type), ['opened'], `${order}`);
    }
  });

  test('rule 3: a newer render marks a render still running; a PNG marks nothing and is not marked by a render', () => {
    const { state } = feed([ask(2, 'render'), ask(3, 'png'), ask(4, 'render'), ask(5, 'png')], OPEN);
    assert.deepEqual([2, 3, 4, 5].map((id) => mustStop(state, id)), [true, false, false, false]);
  });

  test('rule 4: a Stop marks its task; a Stop for a task that ended, or never was, changes nothing', () => {
    const running = feed([ask(2, 'png')], OPEN).state;
    const stopped = step(running, { type: 'stop', of: 2 });
    assert.deepEqual(stopped.commands, []);
    assert.equal(mustStop(stopped.state, 2), true);
    // a second Stop for the same task, a Stop for the open that ended (1) and one for a task that never was (9)
    for (const [state, of] of [[stopped.state, 2], [OPEN, 1], [OPEN, 9], [OPEN, undefined]]) {
      const late = step(state, { type: 'stop', of });
      assert.equal(late.state, state, `${of}`);
      assert.deepEqual(late.commands, [], `${of}`);
    }
  });

  test('rule 5: a marked task answers stopped whatever it made, and the answer it ended with is handed back to be freed', () => {
    for (const made of ['png', 'error', 'stopped']) {
      const { commands } = feed([ask(2, 'png'), { type: 'stop', of: 2 }, end(2, made)], OPEN);
      assert.deepEqual(commands.slice(1), [{ do: 'drop', answer: { type: made } }, { do: 'post', id: 2, answer: { type: 'stopped' } }], made);
    }
    // an open that was stopped and still brings a picture: the picture before stays
    const { state, commands } = feed([ask(2, 'open'), { type: 'stop', of: 2 }, end(2, 'opened', { picture: FOX })], OPEN);
    assert.equal(state.picture, LAKE);
    assert.deepEqual(commands.slice(1), [{ do: 'drop', answer: { type: 'opened' } }, { do: 'post', id: 2, answer: { type: 'stopped' } }]);
  });

  test('rule 5: the screen’s pixels a marked task offers are not kept; those it offered before it was marked stay', () => {
    // render 2 is marked by render 3, render 3 offers its pixels, then render 2 offers those of the older view
    const older = feed([ask(2, 'render'), ask(3, 'render'), offer(3, LAKE, 'view 3', 'pixels 3'), offer(2, LAKE, 'view 2', 'pixels 2')], OPEN);
    assert.deepEqual(older.state.screen, { key: 'view 3', image: 'pixels 3' });
    assert.deepEqual(older.commands.filter((c) => c.do !== 'start'), []);
    // marked by a Stop: nothing is kept
    const stopped = feed([ask(2, 'png'), { type: 'stop', of: 2 }], OPEN).state;
    assert.equal(step(stopped, offer(2, LAKE, 'k', 'pixels')).state, stopped);
    // marked by rule 1, still offering pixels of the picture before
    const replaced = feed([ask(2, 'render'), ask(3, 'open'), end(3, 'opened', { picture: FOX })], OPEN).state;
    assert.equal(step(replaced, offer(2, LAKE, 'k', 'pixels')).state, replaced);
    // offered before the mark: they stay kept after the task is marked and has ended
    const before = feed([ask(2, 'render'), offer(2, LAKE, 'view 2', 'pixels 2'), ask(3, 'render'), end(2, 'stopped')], OPEN).state;
    assert.equal(keptScreen(before, LAKE, 'view 2'), 'pixels 2');
  });

  test('rule 6: no picture, an unknown kind, an id that is no safe integer and an id in use are errors and start nothing', () => {
    for (const kind of ['render', 'png']) {
      const none = step(START, ask(1, kind));
      assert.equal(none.state, START);
      assert.deepEqual(none.commands, error(1, 'no picture'));
    }
    for (const kind of ['sharpen', '', undefined, null, 7, { kind: 'open' }]) {
      const unknown = step(OPEN, ask(2, kind));
      assert.equal(unknown.state, OPEN);
      assert.deepEqual(unknown.commands, error(2, 'unknown task'));
    }
    for (const id of [1.5, NaN, Infinity, 2 ** 53, -(2 ** 53), '2', undefined, null, {}, Symbol('id')]) {
      const odd = step(OPEN, ask(id, 'png'));
      assert.equal(odd.state, OPEN);
      assert.deepEqual(odd.commands, error(id, 'task id is not a safe integer'));
    }
    // ids are keys: zero, a negative one and the largest safe integer start a task
    for (const id of [0, -3, Number.MAX_SAFE_INTEGER]) {
      assert.deepEqual(step(OPEN, ask(id, 'png')).commands, [{ do: 'start', id, kind: 'png', request: {}, picture: LAKE }], `${id}`);
    }
    const running = feed([ask(2, 'png')], OPEN).state;
    const twice = step(running, ask(2, 'render'));
    assert.equal(twice.state, running);
    assert.deepEqual(twice.commands, error(2, 'task id still in use'));
    // one error per message, the id first, then the kind, then the picture
    assert.deepEqual(step(running, ask(2, 'sharpen')).commands, error(2, 'task id still in use'));
    assert.deepEqual(step(START, ask(1, 'sharpen')).commands, error(1, 'unknown task'));
  });

  test('rule 7: a render’s or a PNG’s pixels are kept for the open picture under their key, and forgotten with the picture', () => {
    const key = screenKey(newView(), { pixels: [600, 800], colour: false }, 'dither');
    const other = screenKey(newView(), { pixels: [600, 800], colour: false }, 'bw');
    const image = { pixels: 'of the lake' };
    const running = feed([ask(2, 'render'), ask(3, 'png')], OPEN).state;
    const kept = step(running, offer(2, LAKE, key, image)).state;
    assert.equal(keptScreen(kept, LAKE, key), image);
    assert.equal(keptScreen(kept, LAKE, other), null);
    assert.equal(keptScreen(kept, FOX, key), null);
    // the pixels offered last take the place of the ones before, whichever task offers them
    const newer = step(kept, offer(3, LAKE, other, 'newer')).state;
    assert.equal(keptScreen(newer, LAKE, other), 'newer');
    assert.equal(keptScreen(newer, LAKE, key), null);
    // pixels of a picture that is not the open one, from a task that is not marked, are not kept
    assert.equal(step(kept, offer(3, FOX, other, {})).state, kept);
    assert.equal(keptScreen(START, null, key), null);
    const next = feed([ask(4, 'open'), end(4, 'opened', { picture: FOX })], kept).state;
    assert.equal(next.screen, null);
    assert.equal(keptScreen(next, FOX, key), null);
  });

  test('the key of a screen’s pixels names everything a render reads besides the picture', () => {
    const device = { pixels: [600, 800], colour: true };
    const base = screenKey(newView(), device, 'dither');
    assert.equal(screenKey(newView(), { pixels: [600, 800], colour: true }, 'dither'), base);
    const others = [
      screenKey({ ...newView(), zoom: 2 }, device, 'dither'),
      screenKey({ ...newView(), cx: 0.4 }, device, 'dither'),
      screenKey({ ...newView(), cy: 0.4 }, device, 'dither'),
      screenKey({ ...newView(), fit: 'whole' }, device, 'dither'),
      screenKey({ ...newView(), turned: true }, device, 'dither'),
      screenKey(newView(), { pixels: [800, 600], colour: true }, 'dither'),
      screenKey(newView(), { pixels: [600, 800], colour: false }, 'dither'),
      screenKey(newView(), device, 'colour'),
    ];
    assert.equal(new Set([base, ...others]).size, others.length + 1);
  });

  test('the key holds whether the screen shows colour: pixels kept for a colour screen do not answer a screen without colour, which the render refuses', () => {
    const view = newView();
    const colour = { pixels: [600, 800], colour: true };
    const grey = { pixels: [600, 800], colour: false };
    const kept = feed([ask(2, 'render'), offer(2, LAKE, screenKey(view, colour, 'colour'), 'colour pixels')], OPEN).state;
    assert.equal(keptScreen(kept, LAKE, screenKey(view, colour, 'colour')), 'colour pixels');
    // the worker looks for kept pixels before it renders: the same view and size without colour finds none, and the
    // render it then starts refuses the tone
    assert.equal(keptScreen(kept, LAKE, screenKey(view, grey, 'colour')), null);
    const source = prepareSource(new Uint8ClampedArray(4 * 4 * 4).fill(255), 4, 4);
    assert.throws(() => renderScreen(source, view, grey, 'colour').next(), /^Error: the tone Colour on a device without a colour screen$/);
  });

  test('a key takes only finite numbers, true or false, and text; NaN and Infinity, which JSON writes alike, are refused', () => {
    // JSON.stringify writes NaN, Infinity and -Infinity alike as null, so a key made of them would not tell them apart
    assert.equal(JSON.stringify([NaN, Infinity]), JSON.stringify([-Infinity, null]));
    const device = { pixels: [600, 800], colour: false };
    const refused = (name) => ({ name: 'RangeError', message: `the ${name} of a screen's key is not a finite number, true or false, or text` });
    for (const value of [NaN, Infinity, -Infinity, undefined, null, {}]) {
      const label = String(value);
      for (const name of ['zoom', 'cx', 'cy', 'fit', 'turned']) {
        assert.throws(() => screenKey({ ...newView(), [name]: value }, device, 'dither'), refused(name), `${name} ${label}`);
      }
      assert.throws(() => screenKey(newView(), { pixels: [value, 800], colour: false }, 'dither'), refused('width'), `width ${label}`);
      assert.throws(() => screenKey(newView(), { pixels: [600, value], colour: false }, 'dither'), refused('height'), `height ${label}`);
      assert.throws(() => screenKey(newView(), { pixels: [600, 800], colour: value }, 'dither'), refused('colour'), `colour ${label}`);
      assert.throws(() => screenKey(newView(), device, value), refused('tone'), `tone ${label}`);
    }
  });

  test('a task that does not run is to stop', () => {
    assert.equal(mustStop(START, 7), true);
    assert.equal(mustStop(OPEN, 1), true);
  });

  test('what only a broken worker could send is a fault: step throws', () => {
    assert.throws(() => step(START, end(7, 'png')), /task 7 ended but was not running/);
    const running = feed([ask(2, 'render'), ask(3, 'open')], OPEN).state;
    assert.throws(() => step(running, end(2, 'opened', { picture: FOX })), /task 2 ended as opened/);
    assert.throws(() => step(running, end(3, 'opened')), /task 3 ended as opened/);
    assert.throws(() => step(running, end(3, 'opened', { picture: null })), /task 3 ended as opened/);
    // pixels from a task that never ran, from the open 1 that has ended, from a render that has ended, from an open
    assert.throws(() => step(START, offer(7, null, 'k', {})), /task 7 offered a screen but was not running/);
    assert.throws(() => step(running, offer(1, LAKE, 'k', {})), /task 1 offered a screen but was not running/);
    const done = feed([ask(2, 'render'), end(2, 'rendered')], OPEN).state;
    assert.throws(() => step(done, offer(2, LAKE, 'k', {})), /task 2 offered a screen but was not running/);
    assert.throws(() => step(running, offer(3, LAKE, 'k', {})), /task 3 offered a screen, which only a render or a PNG can/);
    assert.throws(() => step(START, { type: 'paused' }), /not an event: paused/);
  });
});

describe('a walk over orders of events', () => {
  // The rules a second time, written plainly and apart from the machine: what a reader of the rules expects after
  // each event. A world is the machine's state beside that expectation (the open picture, the pixels kept, the tasks
  // running with the picture each started on and whether it is to stop), two counts (events that ask for a task, also
  // those refused, and answers posted) and the next new id. Worlds are never changed, so the walk can branch from each.
  const WORLD = Object.freeze({ state: START, picture: null, kept: null, running: [], asks: 0, answers: 0, nextId: 1 });

  /** What the rules say an event does to a world: the commands, the picture, the pixels kept and the tasks. */
  function expected(world, event) {
    const running = world.running.map((task) => ({ ...task }));
    const commands = [];
    let { picture, kept } = world;
    if (event.type === 'asked') {
      const refuse = (message) => commands.push({ do: 'post', id: event.id, answer: { type: 'error', message } });
      // rule 6, in the machine's order: the id, then the kind, then the picture
      if (!Number.isSafeInteger(event.id)) refuse('task id is not a safe integer');
      else if (running.some((task) => task.id === event.id)) refuse('task id still in use');
      else if (!['open', 'render', 'png'].includes(event.kind)) refuse('unknown task');
      else if (event.kind !== 'open' && picture === null) refuse('no picture');
      else {
        // rules 2 and 3
        if (event.kind !== 'png') for (const task of running) if (task.kind === event.kind) task.toStop = true;
        running.push({ id: event.id, kind: event.kind, on: picture, toStop: false });
        commands.push({ do: 'start', id: event.id, kind: event.kind, request: event.request, picture });
      }
    } else if (event.type === 'stop') {
      // rule 4
      for (const task of running) if (task.id === event.of) task.toStop = true;
    } else if (event.type === 'screen') {
      // rules 5 and 7: kept only from a task that is not to stop, and only when they are of the open picture
      const by = running.find((task) => task.id === event.id);
      if (!by.toStop && event.picture === picture) kept = { key: event.key, image: event.image };
    } else {
      const at = running.findIndex((task) => task.id === event.id);
      const [task] = running.splice(at, 1);
      if (task.toStop) {
        // rule 5
        commands.push({ do: 'drop', answer: event.answer }, { do: 'post', id: event.id, answer: { type: 'stopped' } });
      } else {
        commands.push({ do: 'post', id: event.id, answer: event.answer });
        if (event.answer.type === 'opened') {
          // rule 1
          picture = event.picture;
          kept = null;
          for (const other of running) if (other.kind !== 'open') other.toStop = true;
        }
      }
    }
    return { commands, picture, kept, running };
  }

  const name = (event) => `${event.type}${event.kind ? ` ${event.kind}` : ''}${event.answer ? ` ${event.answer.type}` : ''} ${event.id ?? event.of ?? ''}`.trim();
  /** The events that led here, oldest first. `trail` is a linked list, so a step that holds costs no string. */
  const told = (trail) => (trail ? `${told(trail.before)} > ${name(trail.event)}` : 'start');

  /** The world after an event; fails when the machine and the rules disagree about this step. */
  function advance(world, event, before) {
    const want = expected(world, event);
    const { state, commands } = step(world.state, event);
    try {
      assert.deepEqual(commands, want.commands, 'the commands');
      assert.equal(state.picture, want.picture, 'the open picture');
      assert.deepEqual(state.screen, want.kept, 'the pixels kept');
      assert.deepEqual(state.tasks, want.running.map(({ id, kind, toStop }) => ({ id, kind, marked: toStop })), 'the tasks');
      assert.ok([state, state.tasks, ...state.tasks, state.screen ?? state].every(Object.isFrozen), 'a state that is not frozen');
      for (const command of commands) {
        // what the machine is for: a result reaches the page only for the picture that is open
        if (command.do === 'post' && (command.answer.type === 'rendered' || command.answer.type === 'png')) {
          assert.equal(world.running.find((task) => task.id === command.id).on, state.picture, 'a result for a picture that is not open');
        }
      }
      // and the pixels kept are of the open picture, offered by a task that was not to stop when it offered them
      // (the walk's pixels name the task and the picture they come from)
      if (state.screen !== null) assert.equal(state.screen.image.on, state.picture, 'pixels kept for a picture that is not open');
      if (state.screen !== null && state.screen !== world.state.screen) {
        assert.equal(event.type, 'screen', 'pixels kept by an event that offers none');
        assert.equal(world.running.find((task) => task.id === state.screen.image.by)?.toStop, false, 'pixels kept from a task that is to stop');
      }
    } catch (err) {
      err.message = `${told({ before, event })}\n${err.message}`;
      throw err;
    }
    return {
      state,
      picture: want.picture,
      kept: want.kept,
      running: want.running,
      asks: world.asks + (event.type === 'asked' ? 1 : 0),
      answers: world.answers + commands.filter((c) => c.do === 'post').length,
      nextId: world.nextId + (event.type === 'asked' && event.id === world.nextId ? 1 : 0),
    };
  }

  const frozen = (event) => Object.freeze(event.answer ? { ...event, answer: Object.freeze(event.answer) } : event);

  /**
   * The events the walk tries in a world: a fixed set, not every value an event can carry. For the next new id, a
   * task of each kind and of a kind there is not; a PNG asked for with an id that is not a safe integer (halfway
   * between the last id and the next, so before the first picture it also shows the id is checked first); a Stop for
   * a task that never was, and one for the id asked for last when it does not run (it has ended or was refused); and
   * for each task running, a PNG asked for with its id, a Stop, the ends it can have (an open: opened with a new
   * picture, or refused; a render or a PNG: its result, or an error; a marked task also stopped) and, from a render or
   * a PNG, its screen's pixels of the picture it was started on and of another picture.
   */
  function nextEvents(world) {
    const id = world.nextId;
    const events = [...KINDS, 'sharpen'].map((kind) => ({ type: 'asked', id, kind, request: null }));
    events.push({ type: 'asked', id: id - 0.5, kind: 'png', request: null });
    events.push({ type: 'stop', of: 0 });
    if (id > 1 && !world.running.some((task) => task.id === id - 1)) events.push({ type: 'stop', of: id - 1 });
    for (const task of world.running) {
      events.push({ type: 'asked', id: task.id, kind: 'png', request: null });
      events.push({ type: 'stop', of: task.id });
      if (task.kind === 'open') {
        events.push({ type: 'ended', id: task.id, answer: { type: 'opened' }, picture: { of: task.id } });
        events.push({ type: 'ended', id: task.id, answer: { type: 'refused' } });
      } else {
        events.push({ type: 'ended', id: task.id, answer: { type: task.kind === 'render' ? 'rendered' : 'png' } });
        events.push({ type: 'ended', id: task.id, answer: { type: 'error' } });
        events.push({ type: 'screen', id: task.id, picture: task.on, key: `key of ${task.id}`, image: { by: task.id, on: task.on } });
        // pixels of a picture the task was not started on, which only a broken worker offers
        const stray = { stray: task.id };
        events.push({ type: 'screen', id: task.id, picture: stray, key: `key of ${task.id}`, image: { by: task.id, on: stray } });
      }
      // a task that saw at a pause that it is to stop ends as stopped
      if (task.toStop) events.push({ type: 'ended', id: task.id, answer: { type: 'stopped' } });
    }
    return events.map(frozen);
  }

  /** What the rules say of the screen's pixels a task offers in a world. */
  const offered = (world, event) => {
    if (world.running.find((task) => task.id === event.id).toStop) return 'not kept: the task is to stop';
    return event.picture === world.picture ? 'kept' : 'not kept: not of the open picture';
  };

  test('every order of eight events that change the state, from a fixed set in each state: the machine does what the rules say, and every task is answered once', (t) => {
    const DEPTH = 8;
    let orders = 0;
    let steps = 0;
    let ends = 0;
    const screens = new Map();
    const walk = (world, depth, trail) => {
      if (depth === DEPTH) {
        // let everything still running end: every task asked for has exactly one answer
        let rest = world;
        for (const task of world.running) {
          rest = advance(rest, frozen({ type: 'ended', id: task.id, answer: { type: task.kind === 'open' ? 'refused' : 'error' } }), trail);
          ends += 1;
        }
        assert.deepEqual(rest.state.tasks, [], told(trail));
        assert.equal(rest.answers, rest.asks, `not every task was answered once: ${told(trail)}`);
        orders += 1;
        return;
      }
      for (const event of nextEvents(world)) {
        if (event.type === 'screen') screens.set(offered(world, event), (screens.get(offered(world, event)) ?? 0) + 1);
        const next = advance(world, event, trail);
        steps += 1;
        // A step that returns the very state it was given (an error answer, a Stop that changes nothing, pixels not
        // kept) is compared, but the walk does not go on from it: the states that can follow it are those that can
        // follow the world before it, but for the numbers of new ids, and the walk goes on from that world.
        if (next.state !== world.state) walk(next, depth + 1, { before: trail, event });
      }
    };
    walk(WORLD, 0, null);
    t.diagnostic(`${orders} orders; ${steps} steps compared on the way and ${ends} at their ends; screens offered: ${[...screens].map(([how, n]) => `${how} ${n}`).join(', ')}`);
    assert.ok(orders > 200_000, `${orders} orders walked`);
    assert.ok(steps > 400_000, `${steps} steps compared`);
    for (const how of ['kept', 'not kept: the task is to stop', 'not kept: not of the open picture']) assert.ok(screens.get(how) > 0, `no screen offered that is ${how}`);
  });
});
