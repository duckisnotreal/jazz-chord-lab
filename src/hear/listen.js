// The page's side of the piano model: sends a recording to the worker and
// gives back the notes.

let worker = null;
let jobs = 0;

function getWorker() {
  worker ??= new Worker(new URL('./hear-worker.js', import.meta.url), { type: 'module' });
  return worker;
}

/**
 * @param {Float32Array} pcm mono at 22050 Hz, tuned to A = 440 Hz
 * @param {{onProgress?:(f:number)=>void, onLoading?:(f:number)=>void, shouldStop?:()=>boolean, engine?:string}} [opts]
 *   onLoading: the model is being fetched, 0..1
 * @returns {Promise<{notes:import('../music/theory.js').Note[]|null, engine:string}>} notes null when stopped
 */
export function hearPiano(pcm, { onProgress = () => {}, onLoading = () => {}, shouldStop = () => false, engine } = {}) {
  return new Promise((resolve, reject) => {
    const w = getWorker();
    const id = ++jobs;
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
      else done(resolve, { notes: data.notes, engine: data.engine });
    };
    const onError = (e) => {
      e.preventDefault?.();
      worker = null;
      done(reject, new Error(e.message || 'The listening worker did not start'));
    };
    const watch = setInterval(() => shouldStop() && w.postMessage({ type: 'stop', id }), 250);
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const copy = pcm.slice(); // the caller keeps its own
    w.postMessage({ type: 'listen', id, pcm: copy, engine }, [copy.buffer]);
  });
}
