// The page's side of the piano models: sends sound to their workers and gives
// back what they heard.

let jobs = 0;
const SILENT = 'The piano ear does not answer';

/** A worker that is started with its first job. */
const createAsker = (url) => {
  let worker = null;
  let waiting = 0; // jobs that it has not answered
  /**
   * One job for the worker. `transfer` = buffers it may take over. patience: seconds in sight without a word from it, after
   * which it is closed; an engine that never answers would hold up this song and all later ones.
   */
  const ask = (message, transfer = [], { onProgress = () => {}, onLoading = () => {}, onNotes = () => {}, shouldStop = null, patience = Infinity } = {}) => new Promise((resolve, reject) => {
    worker ??= new Worker(url, { type: 'module' });
    const w = worker;
    const id = ++jobs;
    waiting++;
    let watch = 0;
    let silent = 0;
    // Counted in ticks: a page that was put to sleep has not waited.
    const clock = setInterval(() => {
      if (document.visibilityState === 'hidden' || ++silent < patience) return;
      w.terminate();
      w.dispatchEvent(new ErrorEvent('error', { message: SILENT })); // to all jobs that wait for it
    }, 1000);
    const done = (finish, value) => {
      waiting--;
      clearInterval(watch);
      clearInterval(clock);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      finish(value);
    };
    const onMessage = ({ data }) => {
      silent = 0;
      if (data.id !== id) return;
      if (data.loading !== undefined) onLoading(data.loading);
      else if (data.progress !== undefined) onProgress(data.progress);
      else if (data.notes) onNotes(data.notes);
      else if (data.error) done(reject, Object.assign(new Error(data.error), { unable: data.unable }));
      else done(resolve, { ...data.done, engine: data.engine });
    };
    const onError = (e) => {
      e.preventDefault?.();
      if (worker === w) worker = null;
      done(reject, Object.assign(new Error(e.message || 'The listening worker did not start'), { unable: e.message === SILENT }));
    };
    if (shouldStop) watch = setInterval(() => shouldStop() && w.postMessage({ type: 'stop', id }), 250);
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    w.postMessage({ ...message, id }, transfer);
  });
  /** Give its memory back, if it has nothing to do. The next job starts it again. @returns {boolean} whether it was closed */
  const close = () => {
    if (!worker || waiting) return false;
    worker.terminate();
    worker = null;
    return true;
  };
  return Object.assign(ask, { close });
};
const ask = createAsker(new URL('./hear-worker.js', import.meta.url));
const askPocket = createAsker(new URL('./pocket-worker.js', import.meta.url));

/** Close the piano model, if nothing is being heard; `pianoReady` starts it again. */
export const pianoRests = () => ask.close();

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
 * @param {{onProgress?:(f:number)=>void, onLoading?:(f:number)=>void, shouldStop?:()=>boolean, engine?:string, phone?:boolean, again?:{clean:boolean}, patience?:number}} [opts]
 *   again: this is the last recording once more, without its singer; clean: nobody sings any more
 * @returns {Promise<{notes:import('../music/theory.js').Note[]|null, both?:boolean, pedal?:{start:number, end:number}[], engine:string, seconds:number}>}
 *   notes null when stopped; both: they are those of both rounds; pedal: when the right pedal is down; seconds = what a piece with sound took, 0 when all was silent
 */
export function hearPiano(pcm, { engine, phone, again, ...on } = {}) {
  const copy = pcm.slice();
  return ask({ type: 'listen', pcm: copy, again, engine, phone }, [copy.buffer], on);
}

/**
 * The newest seconds while the music plays.
 * @param {{session:string, pcm:Float32Array, from:number, now:number, tune:number, engine?:string}} window
 *   pcm: at most 16 s, already tuned (its buffer is taken over); from, now: where it is in the recording
 * @returns {Promise<import('./live.js').Heard & {seconds:number}>} seconds = how long it took
 */
export const hearLive = (window) => ask({ type: 'live', ...window }, [window.pcm.buffer]);

/** Load the pocket ear. */
export const pocketReady = (on) => askPocket({ type: 'ready' }, [], on);

/**
 * Let the pocket ear listen to a recording; it keeps what it heard.
 * @param {Float32Array} pcm mono at 22050 Hz; it is copied
 * @param {number} tune
 * @returns {Promise<{heard:number|null}>} what to ask pocketNotes for; null when stopped
 */
export function pocketHear(pcm, tune, on) {
  const copy = pcm.slice();
  return askPocket({ type: 'hear', pcm: copy, tune }, [copy.buffer], on);
}

/**
 * What is left of a recording without a singer, or without the band as well.
 * @param {Float32Array} pcm mono at 22050 Hz; it is copied
 * @param {'instruments'|'piano'|'only piano'|'bass'} way see WAYS in voice.js
 * @param {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean}} on
 * @returns {Promise<{pcm:Float32Array|null, line:import('./tune-line.js').SungLine|null}>} pcm null when stopped; line: what the singer sings
 */
export function leave(pcm, way, on) {
  const copy = pcm.slice();
  return askPocket({ type: 'separate', pcm: copy, way }, [copy.buffer], on);
}

/**
 * One part of a recording, as clean as it gets: on the graphics chip, with the engine of the piano model.
 * @param {Float32Array} pcm mono at 22050 Hz; it is copied
 * @param {'rest'|'bass'} part the rest is the piano
 */
export function onlyPart(pcm, part, { engine, phone, ...on }) {
  const copy = pcm.slice();
  return ask({ type: 'part', pcm: copy, part, engine, phone }, [copy.buffer], on);
}

/** What `leave` does, by the engine of the piano model. */
export function leaveFast(pcm, way, { engine, phone, ...on }) {
  const copy = pcm.slice();
  return ask({ type: 'separate', pcm: copy, way, engine, phone }, [copy.buffer], on);
}

/** Close the worker of the pocket ear, if it has nothing to do: a phone needs its memory for the full model. */
export const pocketRests = () => askPocket.close();

/**
 * The notes that were played, from what the pocket ear heard and the notes of the quick ear.
 * @param {number} heard
 * @param {import('../music/theory.js').Note[]} light
 * @param {boolean} left a singer was taken out of the recording
 * @returns {Promise<{notes:import('../music/theory.js').Note[], strikes:{midi:number, start:number, sure:number}[], agrees:number}>} strikes: all that are
 *   possible, with their chance; agrees: share of the quick ear's surest notes
 *   that the pocket ear heard on its own as well
 */
export const pocketNotes = (heard, light, left, noisy) => askPocket({ type: 'notes', heard, light, left, noisy });

/**
 * What two recordings of one song with a singer say together, after pocketNotes for both of them.
 * @param {number} first what was heard of the recording without the singer
 * @param {number|null} again and of the piano alone, just now; null before that
 * @param {import('./tune-line.js').SungLine|null} line what the singer sings
 * @returns {Promise<{notes:import('../music/theory.js').Note[]}>}
 */
export const pocketBoth = (first, again, line) => askPocket({ type: 'both', first, again, line });

/** The keys that are struck in a short stretch of sound. @param {Float32Array} pcm mono at 22050 Hz; it is taken over @returns {Promise<{strikes:import('../practice/by-ear.js').Strike[]}>} */
export const pocketStrikes = (pcm) => askPocket({ type: 'strikes', pcm }, [pcm.buffer]);
