// Running the engine's generators in slices, so that a web worker that runs them, as the page
// readmarky.com/tools/sleep-screen does, keeps reading its messages (a Stop, a newer render) while it computes. A task
// computes for at most `sliceMs`, then pauses: it yields to the message queue through a MessageChannel (a message is
// answered sooner than a timer, which browsers delay in a hidden tab). After each pause, and only there, the task is
// asked whether it is to stop; a task that is to stop throws Stopped there and reports nothing more, any other reports
// its progress and computes its next slice. Works in a worker and in Node.
//
// The slicer's own state is the queue of pauses waiting for their message, oldest first: each pause adds itself and
// posts one message, and each message that comes back ends the oldest pause, so several tasks driven at once (a
// render still running when a PNG is asked for) take turns in the order they paused and none is left waiting. It
// keeps nothing about tasks: whether one is to stop is the caller's `stopped`, asked after each pause.

export class Stopped extends Error {}

/**
 * @param { { sliceMs?: number, now?: () => number } } [options]
 * @returns { { drive: <T>(gen: Generator<number, T>, hooks?: { progress?: (f: number) => void, stopped?: () => boolean }) => Promise<T>,
 *   pause: () => Promise<void>, close: () => void } }
 */
export function slicer({ sliceMs = 24, now = () => performance.now() } = {}) {
  const channel = new MessageChannel();
  /** @type {(() => void)[]} the pauses waiting for their message, oldest first */
  const waiting = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  const pause = () =>
    new Promise((resolve) => {
      waiting.push(() => resolve(undefined));
      channel.port2.postMessage(0);
    });

  /**
   * Runs `gen` to its end. After every slice of `sliceMs` it pauses, then asks `stopped()`: when that is true it
   * throws Stopped without reporting progress, otherwise it reports the fraction the generator yielded last.
   * @template T
   * @param {Generator<number, T>} gen
   * @param { { progress?: (f: number) => void, stopped?: () => boolean } } [hooks]
   * @returns {Promise<T>}
   */
  async function drive(gen, { progress, stopped } = {}) {
    let last = now();
    for (;;) {
      const step = gen.next();
      if (step.done) return step.value;
      if (now() - last > sliceMs) {
        // pause first and ask after it, so that a task marked while it computed or while it waited stops here and a
        // progress report only ever comes from a task that is not to stop
        await pause();
        if (stopped?.()) throw new Stopped();
        progress?.(step.value);
        last = now();
      }
    }
  }

  return { drive, pause, close: () => (channel.port1.close(), channel.port2.close()) };
}
