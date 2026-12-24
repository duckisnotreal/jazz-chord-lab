// Module worker: loads the piano model and listens, so the page stays smooth.
// A whole recording ('listen'), or the newest seconds while it plays ('live').
// It runs on the graphics card (WebGL), or else on the processor.
import { createListener } from './hear.js';
import { loadModel, useProcessor, vendor } from './store.js';
import { createLive } from './live.js';
import { loadChordNet } from '../music/chord-model.js';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;

/** The engines worth trying here, best first. */
function engines(only) {
  if (only) return [only];
  // On the processor the model needs almost 2 GB: a phone would close the page.
  const processor = phone || navigator.deviceMemory < ROOMY ? [] : ['wasm'];
  const out = [];
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' });
    const name = gl?.getExtension('WEBGL_debug_renderer_info') ? gl.getParameter(0x9246) : gl?.getParameter(gl.RENDERER);
    // Many phones cannot do exact numbers on the graphics chip: no need to download the model there.
    if (gl?.getExtension('EXT_color_buffer_float') && !SOFTWARE.test(name ?? '')) out.push('webgl');
  } catch { /* no WebGL in workers */ }
  return [...out, ...processor];
}

const ROOMY = 4; // GB
let weights; // Promise of the weights, fetched once
function getWeights(report) {
  weights ??= loadModel('piano-model', report);
  weights.catch(() => (weights = undefined)); // allow a retry
  return weights;
}

let current = null; // {engine, listener}
const SPARE = 1e9; // bytes of graphics memory kept for the next step
const SPARE_PHONE = 1.5e8;
let phone = false;
async function start(engine, w) {
  const { tf } = globalThis;
  if (engine === 'wasm') await useProcessor(tf);
  if (engine === 'webgl') tf.env().set('WEBGL_DELETE_TEXTURE_THRESHOLD', phone ? SPARE_PHONE : SPARE);
  if (!(await tf.setBackend(engine))) throw new Error(`${engine} is not available`);
  await tf.ready();
  if (engine === 'webgl' && !tf.env().getBool('WEBGL_RENDER_FLOAT32_ENABLED')) throw new Error('This graphics card is not exact enough');
  return { engine, listener: createListener(tf, w) };
}

let left = null; // engines not tried yet
let stopped = 0; // jobs up to this id are no longer wanted
let live = null; // {session, chart}

/** Do `work` with the best engine that can do it. */
async function withEngine(post, engine, work) {
  left ??= engines(engine);
  if (!left.length) throw new Error('No engine here can run the piano model');
  // What has to be downloaded comes first: a bad connection says nothing about an engine.
  const [w] = await Promise.all([getWeights((f) => post({ loading: f })), import(vendor('tf.min.js'))]);
  for (;;) {
    try {
      current ??= await start(left[0], w);
      return await work(current.listener);
    } catch (err) {
      // This engine does not work here: try the next one.
      current = null;
      if (left.length < 2) throw err;
      left = left.slice(1);
    }
  }
}

const jobs = {
  /** Which engine it will be, and how many seconds one piece takes. known = what an earlier visit found. */
  async ready({ engine, phone: small, known }, post) {
    phone = Boolean(small);
    let seconds = 0;
    await withEngine(post, engine, async (listener) => {
      const same = known?.engine === left[0] ? known.seconds : 0;
      if (same && left[0] === 'wasm') return (seconds = same);
      const noise = Float32Array.from({ length: 690 * 512 }, () => Math.random() * 0.01);
      let t = performance.now();
      await listener.listenNow(noise);
      if (same) return (seconds = same);
      if (left[0] !== 'wasm') {
        t = performance.now(); // the first time, the graphics card prepared its programs
        await listener.listenNow(noise);
      }
      seconds = (performance.now() - t) / 1000;
    });
    return { seconds };
  },
  async listen({ id, pcm, engine }, post) {
    const took = [];
    const notes = await withEngine(post, engine, (listener) =>
      listener.listen(pcm, { onPiece: (s) => took.push(s), onProgress: (f) => post({ progress: f }), shouldStop: () => id <= stopped }));
    took.sort((a, b) => a - b);
    return { notes, seconds: took[took.length >> 1] ?? 0 };
  },
  async live({ session, pcm, from, now, tune, engine }, post) {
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
      post({ error: String(err?.message ?? err) });
    }
  });
};
