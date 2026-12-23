// Module worker: loads the piano model and listens, so the page stays smooth.
// A whole recording ('listen'), or the newest seconds while it plays ('live').
// It runs on the graphics card (WebGPU, else WebGL), or on the processor.
import { createListener } from './hear.js';
import { unpackWeights } from './weights.js';
import { createLive } from './live.js';
import { loadChordNet } from '../music/chord-model.js';

const vendor = (path) => new URL(`../../vendor/${path}`, import.meta.url).href;
const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|software/i;

/** The engines worth trying here, best first. */
async function engines(only) {
  if (only) return [only];
  const out = [];
  try {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    const info = adapter?.info ?? {};
    if (adapter && !info.isFallbackAdapter && !adapter.isFallbackAdapter && !SOFTWARE.test(`${info.vendor} ${info.architecture} ${info.description}`)) out.push('webgpu');
  } catch { /* no WebGPU */ }
  try {
    const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
    const name = gl?.getExtension('WEBGL_debug_renderer_info') ? gl.getParameter(0x9246) : gl?.getParameter(gl.RENDERER);
    if (gl && !SOFTWARE.test(name ?? '')) out.push('webgl');
  } catch { /* no WebGL in workers */ }
  return [...out, 'wasm'];
}

const CACHE = 'piano-model';
let weights; // Promise of the weights, fetched once and kept for the next visit
function getWeights(report) {
  weights ??= (async () => {
    const index = await fetch(vendor('piano-model/weights.json')).then((r) => r.json());
    const url = `${vendor('piano-model/weights.bin')}?v=${index.version}`;
    const store = await self.caches?.open(CACHE).catch(() => null);
    const kept = await store?.match(url).catch(() => null);
    if (kept) {
      const buffer = await kept.arrayBuffer();
      if (buffer.byteLength === index.bytes) return unpackWeights(index, buffer);
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`The piano model did not load (${response.status})`);
    const bytes = new Uint8Array(index.bytes);
    let n = 0;
    for (const reader = response.body.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > index.bytes) throw new Error('The piano model is not the expected one');
      bytes.set(value, n);
      n += value.length;
      report(n / index.bytes);
    }
    if (n !== index.bytes) throw new Error('The piano model did not load completely');
    await store?.put(url, new Response(bytes)).catch(() => {}); // no room: load it again next time
    return unpackWeights(index, bytes.buffer);
  })();
  weights.catch(() => (weights = undefined)); // allow a retry
  return weights;
}

let current = null; // {engine, listener}
const SPARE = 1e9; // bytes of graphics memory kept for the next step
const SPARE_PHONE = 1.5e8;
let phone = false;
async function start(engine, report) {
  await import(vendor('tf.min.js'));
  const { tf } = globalThis;
  if (engine === 'webgpu') await import(vendor('tf/tf-backend-webgpu.min.js'));
  if (engine === 'wasm') {
    await import(vendor('tf/tf-backend-wasm.min.js'));
    tf.wasm.setWasmPaths({
      'tfjs-backend-wasm.wasm': vendor('tf/tfjs-backend-wasm.wasm'),
      'tfjs-backend-wasm-simd.wasm': vendor('tf/tfjs-backend-wasm-simd.wasm'),
      'tfjs-backend-wasm-threaded-simd.wasm': vendor('tf/tfjs-backend-wasm-simd.wasm'),
    });
  }
  const w = await getWeights(report);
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
  left ??= await engines(engine);
  for (;;) {
    try {
      current ??= await start(left[0], (f) => post({ loading: f }));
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
  /** Which engine it will be, and how many seconds one piece takes. */
  async ready({ engine, phone: small }, post) {
    phone = Boolean(small);
    let seconds = 0;
    await withEngine(post, engine, async (listener) => {
      const noise = Float32Array.from({ length: 690 * 512 }, () => Math.random() * 0.01);
      let t = performance.now();
      await listener.listenNow(noise);
      if (left[0] !== 'wasm') {
        t = performance.now(); // the first time, the graphics card prepared its programs
        await listener.listenNow(noise);
      }
      seconds = (performance.now() - t) / 1000;
    });
    return { seconds };
  },
  async listen({ id, pcm, engine }, post) {
    const notes = await withEngine(post, engine, (listener) =>
      listener.listen(pcm, { onProgress: (f) => post({ progress: f }), shouldStop: () => id <= stopped }));
    return { notes };
  },
  async live({ session, pcm, from, now, tune, engine }, post) {
    if (live?.session !== session) live = { session, chart: createLive(await loadChordNet()) };
    const t = performance.now();
    const heard = await withEngine(post, engine, (listener) => listener.listenNow(pcm));
    const notes = heard.map((x) => ({ ...x, start: from + x.start / tune, end: from + x.end / tune }));
    const { chart, current } = live.chart.hear(notes, from, now);
    return { chart, now: current, seconds: (performance.now() - t) / 1000 };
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
