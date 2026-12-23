// The page's side of the piano model: sends sound to the worker and gives back
// what it heard.

let worker = null;
let jobs = 0;

function getWorker() {
  worker ??= new Worker(new URL('./hear-worker.js', import.meta.url), { type: 'module' });
  return worker;
}

/** One job for the worker. `transfer` = buffers it may take over. */
function ask(message, transfer = [], { onProgress = () => {}, onLoading = () => {}, shouldStop = null } = {}) {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    const id = ++jobs;
    let watch = 0;
    const done = (finish, value) => {
      clearInterval(watch);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      finish(value);
    };
    const onMessage = ({ data }) => {
      if (data.id !== id) return;
      if (data.loading !== undefined) onLoading(data.loading);
      else if (data.progress !== undefined) onProgress(data.progress);
      else if (data.error) done(reject, new Error(data.error));
      else done(resolve, { ...data.done, engine: data.engine });
    };
    const onError = (e) => {
      e.preventDefault?.();
      if (worker === w) worker = null;
      done(reject, new Error(e.message || 'The listening worker did not start'));
    };
    if (shouldStop) watch = setInterval(() => shouldStop() && w.postMessage({ type: 'stop', id }), 250);
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ ...message, id }, transfer);
  });
}

/**
 * Load the model and see how fast it is here.
 * @param {{onLoading?:(f:number)=>void, phone?:boolean, engine?:string, known?:{engine:string, seconds:number}|null}} [opts]
 *   onLoading: the model is being fetched, 0..1; phone: go easy on the memory; known: the result of an earlier visit
 * @returns {Promise<{engine:string, seconds:number}>} seconds one piece of 16 s takes
 */
export const pianoReady = ({ engine, phone, known, ...on } = {}) => ask({ type: 'ready', engine, phone, known }, [], on);

/**
 * All notes of a recording.
 * @param {Float32Array} pcm mono at 22050 Hz, tuned to A = 440 Hz; it is copied
 * @param {{onProgress?:(f:number)=>void, onLoading?:(f:number)=>void, shouldStop?:()=>boolean, engine?:string}} [opts]
 * @returns {Promise<{notes:import('../music/theory.js').Note[]|null, engine:string, seconds:number}>} notes null when
 *   stopped; seconds = what a piece with sound took, 0 when all was silent
 */
export function hearPiano(pcm, { engine, ...on } = {}) {
  const copy = pcm.slice();
  return ask({ type: 'listen', pcm: copy, engine }, [copy.buffer], on);
}

/**
 * The newest seconds while the music plays.
 * @param {{session:string, pcm:Float32Array, from:number, now:number, tune:number, engine?:string}} window
 *   pcm: at most 16 s, already tuned (its buffer is taken over); from, now: where it is in the recording
 * @returns {Promise<import('./live.js').Heard & {seconds:number}>} seconds = how long it took
 */
export const hearLive = (window) => ask({ type: 'live', ...window }, [window.pcm.buffer]);
