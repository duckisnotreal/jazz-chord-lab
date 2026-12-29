// Module worker: loads the piano model and listens, so the page stays smooth.
// A whole recording ('listen'), or the newest seconds while it plays ('live').
// It runs on the graphics chip (WebGPU or WebGL), or else on the processor.
import { settleTwice } from './decode.js';
import { HOP } from './features.js';
import { PIECE, createListener } from './hear.js';
import { hearsRight, tuneSound } from './check.js';
import { within } from './download.js';
import { graphicsRest, loadModel, oldGraphicsRest, useNewGraphics, useProcessor, vendor } from './store.js';
import { createLive } from './live.js';
import { loadKernels } from './kernels.js';
import { loadChordNet } from '../music/chord-model.js';
import { createNetwork, takeAllApart } from './parts.js';
import { sungLine } from './tune-line.js';
import { networksFor, separate } from './voice.js';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;

/** Whether there is a real graphics chip behind WebGPU. */
async function newGraphics() {
  try {
    const card = await within(navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }), ANSWERS);
    const { vendor: maker, architecture, device, description, isFallbackAdapter } = card?.info ?? {};
    return Boolean(card) && !isFallbackAdapter && !card.isFallbackAdapter && !SOFTWARE.test(`${maker} ${architecture} ${device} ${description}`);
  } catch {
    return false;
  }
}
function oldGraphics() {
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' });
    const name = gl?.getExtension('WEBGL_debug_renderer_info') ? gl.getParameter(0x9246) : gl?.getParameter(gl.RENDERER);
    // iPhones cannot do exact numbers this way.
    return Boolean(gl?.getExtension('EXT_color_buffer_float')) && !SOFTWARE.test(name ?? '');
  } catch {
    return false; // no WebGL in workers
  }
}

/** The engines worth trying here, best first. */
async function engines(only) {
  if (only) return [only];
  const webgpu = (await newGraphics()) ? ['webgpu'] : [];
  const webgl = oldGraphics() ? ['webgl'] : [];
  const processor = navigator.deviceMemory < ROOMY ? [] : ['wasm'];
  return phone ? [...webgpu, ...webgl, ...processor] : [...webgl, ...webgpu, ...processor];
}

const ANSWERS = 3000; // ms
const SLOW = 30; // s for the test tune: slow enough to know without a second time
const ROOMY = 4; // GB
const EACH = 2; // GB of the computer for each helper; it needs half a GB
const HELPERS = 2;
const HELPS = 180_000; // ms: a helper that takes longer for one piece does not help

/** On a processor the pieces of a recording are shared out: this many hear it besides this worker. A phone has no room for them. */
const helpersHere = () => (phone || !globalThis.Worker ? 0 : Math.max(0, Math.min(HELPERS, (navigator.hardwareConcurrency ?? 2) - 2, (navigator.deviceMemory ?? ROOMY) / EACH - 1)));

/** Workers like this one that hear single pieces of `pcm`. @returns {{hear:((k:number)=>Promise<any>)[], close:()=>void}} */
function callHelpers(pcm) {
  const workers = Array.from({ length: helpersHere() }, () => new Worker(import.meta.url, { type: 'module' }));
  for (const w of workers) w.postMessage({ id: 1, type: 'take', pcm });
  let id = 1;
  const ask = (w, k) => new Promise((resolve, reject) => {
    const mine = ++id;
    w.onerror = (e) => {
      e.preventDefault(); // it is not this worker that failed
      reject(new Error(e.message));
    };
    w.onmessage = ({ data }) => {
      if (data.error) reject(new Error(data.error));
      else if (data.id === mine && data.done) resolve(data.done);
    };
    w.postMessage({ id: mine, type: 'piece', k });
  });
  const hear = workers.map((w) => async (k) => {
    const done = await within(ask(w, k), HELPS);
    if (!done) throw new Error('A helper does not answer');
    return done.piece;
  });
  return { hear, close: () => workers.forEach((w) => w.terminate()) };
}
let weights; // Promise of the weights, fetched once
function getWeights(report) {
  weights ??= loadModel('piano-model', report);
  weights.catch(() => (weights = undefined)); // allow a retry
  return weights;
}

let current = null; // {engine, listener, lost}
const proven = new Set(); // engines that heard the test tune right
const SPARE = 1e9; // bytes of graphics memory kept for the next step
const SPARE_PHONE = 1e8;
const PARTS_PHONE = 4; // the large steps are done in so many parts
const HEADS = 2; // of the network that takes a recording apart, at once: more do not fit into one piece of graphics memory
const HEADS_PHONE = 1;
let phone = false;
async function start(engine, w) {
  const { tf } = globalThis;
  if (engine === 'wasm') await useProcessor(tf);
  const spare = phone ? SPARE_PHONE : SPARE;
  if (engine === 'webgpu' && phone) tf.env().set('WEBGPU_DEFERRED_SUBMIT_BATCH_SIZE', 1); // memory is free again after each step
  if (engine === 'webgl') tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', spare);
  if (!(await tf.setBackend(engine))) throw new Error(`${engine} is not available`);
  await tf.ready();
  if (engine === 'webgl' && !tf.env().getBool('WEBGL_RENDER_FLOAT32_ENABLED')) throw new Error('This graphics card is not exact enough');
  const rest = engine === 'webgpu' ? graphicsRest(tf, spare) : undefined;
  const kernels = engine === 'wasm' ? await loadKernels() : null;
  return { engine, rest, lost: taken(tf, engine), listener: createListener(tf, w, { parts: phone ? PARTS_PHONE : 1, rest, kernels }) };
}

/** Rejects when the graphics chip is taken away: TensorFlow.js would wait for its answer for ever. */
function taken(tf, engine) {
  const lost = new Promise((_, reject) => {
    const gone = () => reject(new Error('The graphics chip was taken away'));
    if (engine === 'webgpu') tf.backend().device.lost.then(gone);
    if (engine === 'webgl') tf.backend().canvas.addEventListener('webglcontextlost', gone);
  });
  lost.catch(() => {}); // it may happen while nothing is asked
  return lost;
}

/**
 * A phone takes the graphics chip away from a page that is not in sight. An engine that lost it is made anew.
 */
function renew(engine) {
  const { registry, registryFactory } = globalThis.tf.engine();
  if (!registry[engine]) return;
  const { factory, priority } = registryFactory[engine];
  globalThis.tf.removeBackend(engine);
  globalThis.tf.registerBackend(engine, factory, priority);
}
const LOADING = 0.15; // of the way, the first time
const LOSSES = 4; // times in one job that it is made anew without getting any further
const PAUSE = 1000; // ms before that, longer each time

let left = null; // engines not tried yet
let stopped = 0; // jobs up to this id are no longer wanted
let live = null; // {session, chart}
let before = null; // {samples, heard}: the last recording, for a second round
let given = null; // a helper: the recording

/** Do `work` with the best engine that can do it. */
async function withEngine(post, engine, work, got = () => 0) {
  left ??= await engines(engine);
  if (!left.length) throw unable(new Error('No engine here can run the piano model'));
  // What has to be downloaded comes first: a bad connection says nothing about an engine.
  const [w] = await Promise.all([getWeights((f) => post({ loading: f })), import(vendor('tf.min.js'))]);
  for (let losses = 0, before = got(); ; ) {
    if (left[0] === 'webgpu') await useNewGraphics(); // this too: outside of what tells whether the engine works
    try {
      current ??= await start(left[0], w);
      return await Promise.race([work(current.listener), current.lost]);
    } catch (err) {
      current = null;
      if (got() > before) losses = 0;
      before = got();
      if (proven.has(left[0]) && losses++ < LOSSES) {
        // It works here, but something went wrong: once more.
        await new Promise((resolve) => setTimeout(resolve, PAUSE * losses));
        renew(left[0]);
        continue;
      }
      // This engine does not work here: it gives its memory back, and the next one is tried. The last one is not asked
      // again with the next song.
      const works = proven.has(left[0]);
      const last = left.length < 2;
      try { renew(left[0]); } catch { /* it was never there */ }
      if (!last || !works) left = left.slice(1);
      if (last) throw works ? err : unable(err);
    }
  }
}

/** Not a bad line: this device cannot do it. */
const unable = (err) => Object.assign(err, { unable: true });

const jobs = {
  /** A helper gets the recording, and then hears one piece of it after the other. */
  async take({ pcm }) {
    given = pcm;
    return {};
  },
  async piece({ k }, post) {
    return { piece: await withEngine(post, 'wasm', (listener) => listener.piece(given, k)) };
  },
  /** Which engine it will be, and how many seconds one piece takes. known = what an earlier visit found. */
  async ready({ engine, phone: small, known }, post) {
    phone = Boolean(small);
    let seconds = 0;
    await withEngine(post, engine, async (listener) => {
      const same = known?.engine === left[0] ? known.seconds : 0;
      if (same && left[0] === 'wasm') return (seconds = same);
      const sound = tuneSound(PIECE);
      let t = performance.now();
      if (!hearsRight(await listener.listenNow(sound))) throw new Error('This device hears wrong notes');
      proven.add(left[0]);
      if (same) return (seconds = same);
      if (left[0] !== 'wasm' && performance.now() - t < SLOW * 1000) {
        t = performance.now(); // the first time, the graphics card prepared its programs
        await listener.listenNow(sound);
      }
      seconds = (performance.now() - t) / 1000;
      if (left[0] === 'wasm') seconds /= 1 + helpersHere();
    });
    return { seconds };
  },
  /** again: this is the last recording once more, without its singer; then the notes are those of both rounds. {clean}: see settleTwice */
  async listen({ id, pcm, again, engine, phone: small }, post) {
    phone ||= Boolean(small);
    const took = [];
    const heard = []; // kept when an engine has to start again
    const first = again && before?.samples === pcm.length ? before.heard : null;
    before = null;
    const all = await withEngine(post, engine, async (listener) => {
      const helpers = current.engine === 'wasm' && pcm.length > PIECE * HOP ? callHelpers(pcm) : null;
      try {
        return await listener.listen(pcm, { heard, helpers: helpers?.hear, onPiece: (s) => took.push(s), onProgress: (f) => post({ progress: f }), onNotes: (notes) => post({ notes }), shouldStop: () => id <= stopped });
      } finally {
        helpers?.close();
      }
    }, () => heard.length);
    took.sort((a, b) => a - b);
    if (all && !again) before = { samples: pcm.length, heard };
    const both = all && first ? { notes: settleTwice(...[first, heard].map((pieces) => pieces.filter(Boolean)), PIECE, pcm.length / HOP, again.clean), both: true } : {};
    return { notes: null, ...all, ...both, seconds: took[took.length >> 1] ?? 0 };
  },
  /** One part of a recording, see PARTS in parts.js, and what the singer sings. Too much for a processor. */
  async part({ id, pcm, part, engine, phone: small }, post) {
    phone ||= Boolean(small);
    const heard = []; // kept when an engine has to start again
    const { left: rest, err } = await withEngine(post, engine, async () => {
      if (current.engine === 'wasm') return { err: new Error('No graphics chip') };
      let network;
      try {
        network = createNetwork(globalThis.tf, await loadModel('parts-model', (f) => post({ progress: f * LOADING })), { heads: phone ? HEADS_PHONE : HEADS });
        const onProgress = (f) => post({ progress: LOADING + f * (1 - LOADING) });
        return { left: await takeAllApart(network, pcm, { wanted: [part, 'voice'], heard, onProgress, shouldStop: () => id <= stopped, rest: current.rest ?? oldGraphicsRest(globalThis.tf) }) };
      } catch (err) {
        return { err }; // it says nothing about how well the engine listens
      } finally {
        network?.dispose();
      }
    }, () => heard.length);
    if (err) throw err;
    return { pcm: rest?.[part] ?? null, line: rest ? sungLine(rest.voice) : null };
  },
  /** What is left of a recording, see voice.js: a graphics chip does it many times faster than the pocket ear's worker. */
  async separate({ id, pcm, way, engine, phone: small }, post) {
    phone ||= Boolean(small);
    // What goes wrong here says nothing about how well the engine listens.
    const { left: rest, err } = await withEngine(post, engine, () =>
      separate(globalThis.tf, pcm, networksFor(way, loadModel), { onProgress: (f) => post({ progress: f }), shouldStop: () => id <= stopped }).then((left) => ({ left }), (err) => ({ err })));
    if (err) throw err;
    return { pcm: rest?.left ?? null, line: rest?.voice ? sungLine(rest.voice) : null };
  },
  async live({ session, pcm, from, now, tune, engine, phone: small }, post) {
    phone ||= Boolean(small);
    if (live?.session !== session) live = { session, chart: createLive(await loadChordNet()) };
    const t = performance.now();
    const heard = await withEngine(post, engine, (listener) => listener.listenNow(pcm));
    const notes = heard.map((x) => ({ ...x, start: from + x.start / tune, end: from + x.end / tune }));
    return { ...live.chart.hear(notes, from, now), seconds: (performance.now() - t) / 1000 };
  },
};

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  if (data.type === 'stop') {
    stopped = Math.max(stopped, data.id);
    return;
  }
  const post = (m) => self.postMessage({ id: data.id, engine: current?.engine, ...m });
  queue = queue.then(async () => {
    try {
      if (data.id <= stopped) return post({ done: { notes: null } });
      post({ done: await jobs[data.type](data, post) });
    } catch (err) {
      post({ error: String(err?.message ?? err), unable: Boolean(err?.unable) });
    }
  });
};
