// Arrange + verify for the Transcribe tab, in a module worker when the
// browser allows (long files keep the page responsive), else on this thread.
import { createSteps } from './arrange-steps.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {{pcm:Float32Array, sr:number, tune?:number, sentTo?:any}} Source sentTo remembers which worker has it */

let worker; // Worker | false (inline) | undefined (not tried)
let jobs = 0;
const inline = createSteps();
const ids = new WeakMap(); // list of notes -> its number

function getWorker() {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./arrange-worker.js', import.meta.url), { type: 'module' });
    } catch {
      worker = false;
    }
  }
  return worker;
}

/**
 * One job. Inline fallback: used when module workers are unavailable (the
 * Worker constructor throws) or the worker fails to start (its 'error' event).
 * The page then blocks while it works (a few seconds on a 10-minute file) but
 * the result is the same.
 */
function ask(src, type, job, onCheck) {
  const here = async () => (type === 'live' ? inline.live(job) : inline.arrange(src, job, onCheck));
  const w = getWorker();
  if (!w) return here();
  if (src && src.sentTo !== w) {
    w.postMessage({ type: 'source', pcm: src.pcm, sr: src.sr, tune: src.tune });
    src.sentTo = w;
  }
  const id = ++jobs;
  return new Promise((resolve, reject) => {
    const done = () => {
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
    };
    const onMsg = (e) => {
      if (e.data.id !== id) return;
      if (e.data.stage) return onCheck();
      done();
      if (e.data.error) reject(new Error(e.data.error));
      else resolve(e.data.result);
    };
    const onErr = (e) => {
      // The module worker could not start: do the work here instead.
      e.preventDefault?.();
      done();
      worker = false;
      here().then(resolve, reject);
    };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    w.postMessage({ ...job, type, id });
  });
}

/**
 * arrange then verifyArrangement; onCheck() when the check starts.
 * @param {Source} src sent to the worker once and reused
 * @param {{notes:Note[], close?:boolean}} heard close: heard by the piano model
 * @param {number} split
 * @param {number|undefined} bpm
 * @param {()=>void} onCheck
 * @returns {Promise<Arrangement>}
 */
export function arrangeAndCheck(src, { notes, close = false }, split, bpm, onCheck) {
  if (!ids.has(notes)) ids.set(notes, ++jobs);
  return ask(src, 'run', { notes, notesId: ids.get(notes), close, split, bpm }, onCheck);
}

/**
 * The chords so far while listening, from the notes of the newest window.
 * @param {{session:string, notes:Note[], from:number, now:number}} heard from, now: the window, in seconds;
 *   session: a new one starts a new chart
 * @returns {Promise<import('../hear/live.js').Heard>} rejects when the chord network does not load
 */
export const readLive = (heard) => ask(null, 'live', heard, () => {});
