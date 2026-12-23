// Module worker: loads the piano model and listens, so the page stays smooth.
// It runs on the graphics card (WebGPU, else WebGL), or on the processor.
import { createListener } from './hear.js';
import { unpackWeights } from './weights.js';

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

let weights; // Promise of the weights, fetched once
function getWeights(report) {
  weights ??= (async () => {
    const [index, response] = await Promise.all([fetch(vendor('piano-model/weights.json')).then((r) => r.json()), fetch(vendor('piano-model/weights.bin'))]);
    if (!response.ok) throw new Error(`The piano model did not load (${response.status})`);
    const bytes = new Uint8Array(index.bytes);
    let n = 0;
    for (const reader = response.body.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes.set(value, n);
      n += value.length;
      report(n / index.bytes);
    }
    if (n !== index.bytes) throw new Error('The piano model did not load completely');
    return unpackWeights(index, bytes.buffer);
  })();
  weights.catch(() => (weights = undefined)); // allow a retry
  return weights;
}

let current = null; // {engine, listener}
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
  if (!(await tf.setBackend(engine))) throw new Error(`${engine} is not available`);
  await tf.ready();
  if (engine === 'webgl' && !tf.env().getBool('WEBGL_RENDER_FLOAT32_ENABLED')) throw new Error('This graphics card is not exact enough');
  return { engine, listener: createListener(tf, w) };
}

let left = null; // engines not tried yet
let stopped = 0; // jobs up to this id are no longer wanted

async function run({ id, pcm, engine }) {
  const post = (m) => self.postMessage({ id, ...m });
  left ??= await engines(engine);
  for (;;) {
    try {
      current ??= await start(left[0], (f) => post({ loading: f }));
      const notes = await current.listener.listen(pcm, {
        onProgress: (f) => post({ progress: f, engine: current.engine }),
        shouldStop: () => id <= stopped,
      });
      return post({ notes, engine: current.engine });
    } catch (err) {
      // This engine does not work here: try the next one.
      current = null;
      if (left.length < 2) return post({ error: String(err?.message ?? err) });
      left = left.slice(1);
    }
  }
}

let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  if (data.type === 'stop') stopped = Math.max(stopped, data.id);
  else queue = queue.then(() => run(data));
};
