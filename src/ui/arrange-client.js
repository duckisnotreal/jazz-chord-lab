// Arrange + verify for the Transcribe tab, in a module worker when the
// browser allows (long files keep the page responsive), else on this thread.
import { cleanNotes } from '../analysis/clean.js';
import { arrange } from '../arrange/arrange.js';
import { verifyArrangement } from '../arrange/verify.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

let worker; // Worker | false (inline) | undefined (not tried)
let workerMsg = 0;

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

// Inline fallback: used when module workers are unavailable (the Worker
// constructor throws) or the worker fails to start (its 'error' event). It runs
// the same arrange + verify on the main thread, so the page blocks while it
// works (a few seconds on a 10-minute file) but the result is the same.
function arrangeInline(src, heard, split, bpm, onCheck) {
  if (src.cleaned?.from !== heard) src.cleaned = { from: heard, notes: cleanNotes(heard, src) };
  const { notes } = src.cleaned;
  const arr = arrange(notes, { split, bpm, heard });
  onCheck();
  return verifyArrangement(arr, src.pcm, src.sr, notes, src.tune);
}

/**
 * arrange then verifyArrangement; onCheck() when the check starts.
 * src is sent to the worker once (src.sentTo remembers it) and reused.
 * @param {{pcm:Float32Array, sr:number, tune?:number, sentTo?:any, notesId?:number, sentNotes?:any, cleaned?:any}} src
 * @param {import('../music/theory.js').Note[]} notes
 * @param {number} split
 * @param {number|undefined} bpm
 * @param {()=>void} onCheck
 * @returns {Promise<Arrangement>}
 */
export function arrangeAndCheck(src, notes, split, bpm, onCheck) {
  const w = getWorker();
  if (!w) return Promise.resolve().then(() => arrangeInline(src, notes, split, bpm, onCheck));
  if (src.sentTo !== w) {
    w.postMessage({ type: 'source', pcm: src.pcm, sr: src.sr, tune: src.tune });
    src.sentTo = w;
  }
  const id = ++workerMsg;
  if (src.sentNotes !== notes) Object.assign(src, { sentNotes: notes, notesId: id });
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
      else resolve(e.data.arr);
    };
    const onErr = (e) => {
      // The module worker could not start: do the work here instead.
      e.preventDefault?.();
      done();
      worker = false;
      Promise.resolve().then(() => arrangeInline(src, notes, split, bpm, onCheck)).then(resolve, reject);
    };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    w.postMessage({ type: 'run', id, notes, notesId: src.notesId, split, bpm });
  });
}
