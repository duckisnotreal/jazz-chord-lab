// The files of a model: fetched once with a report of how far it is, checked,
// and kept in the browser for the next visit.
import { unpackWeights } from './weights.js';

const CACHE = 'piano-model';
const STALLED = 20_000; // ms without a byte: the download has died

/** The address of a file under vendor/. */
export const vendor = (path) => new URL(`../../vendor/${path}`, import.meta.url).href;

/**
 * The weights of vendor/<folder>: weights.json tells what is in weights.bin, or in the files it was cut into (some
 * servers take no file above 25 MB).
 * @param {string} folder
 * @param {(f:number)=>void} report 0..1
 * @returns {Promise<Record<string, {data:Float32Array, shape:number[]}>>}
 */
export async function loadModel(folder, report) {
  const line = new AbortController();
  let patience = 0;
  const alive = () => {
    clearTimeout(patience);
    patience = setTimeout(() => line.abort(new Error('The piano model stopped loading')), STALLED);
  };
  try {
    return await load(folder, report, line.signal, alive);
  } finally {
    clearTimeout(patience);
  }
}

/** @param {AbortSignal} signal @param {()=>void} alive called whenever something arrives */
async function load(folder, report, signal, alive) {
  alive();
  const index = await fetch(vendor(`${folder}/weights.json`), { signal }).then((r) => r.json());
  alive();
  const url = `${vendor(`${folder}/weights.bin`)}?v=${index.version}`;
  const store = await self.caches?.open(CACHE).catch(() => null);
  const kept = await store?.match(url).catch(() => null);
  if (kept) {
    report(1);
    const buffer = await kept.arrayBuffer();
    if (buffer.byteLength === index.bytes) return unpackWeights(index, buffer);
  }
  const bytes = new Uint8Array(index.bytes);
  let n = 0;
  for (const file of index.files ?? ['weights.bin']) {
    alive();
    const response = await fetch(`${vendor(`${folder}/${file}`)}?v=${index.version}`, { signal });
    if (!response.ok) throw new Error(`The piano model did not load (${response.status})`);
    for (const reader = response.body.getReader(); ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      if (n + value.length > index.bytes) throw new Error('The piano model is not the expected one');
      bytes.set(value, n);
      n += value.length;
      report(n / index.bytes);
    }
  }
  if (n !== index.bytes) throw new Error('The piano model did not load completely');
  await store?.put(url, new Response(bytes)).catch(() => {}); // no room: load it again next time
  return unpackWeights(index, bytes.buffer);
}

/** Point TensorFlow.js (already loaded) at its engine for the processor. */
export async function useProcessor(tf) {
  await import(vendor('tf/tf-backend-wasm.min.js'));
  tf.wasm.setWasmPaths({
    'tfjs-backend-wasm.wasm': vendor('tf/tfjs-backend-wasm.wasm'),
    'tfjs-backend-wasm-simd.wasm': vendor('tf/tfjs-backend-wasm-simd.wasm'),
    'tfjs-backend-wasm-threaded-simd.wasm': vendor('tf/tfjs-backend-wasm-simd.wasm'),
  });
}

/** Give TensorFlow.js (already loaded) its engine for WebGPU, the way to the graphics chip that iPhones have too. */
export const useNewGraphics = () => import(vendor('tf/tf-backend-webgpu.min.js'));

/**
 * With WebGPU: wait until the graphics chip has done what it was told, and give back the memory that is only kept for
 * later when that is more than `spare` bytes. (TensorFlow.js keeps every buffer for the next result of the same size.)
 */
export const graphicsRest = (tf, spare) => async () => {
  const engine = tf.backend();
  engine.ensureCommandEncoderReady();
  engine.endComputePassEncoder();
  engine.submitQueue();
  await engine.queue.onSubmittedWorkDone();
  const kept = engine.bufferManager;
  if (kept.numBytesAllocated - kept.numBytesUsed <= spare) return;
  for (const buffers of kept.freeBuffers.values()) {
    for (const buffer of buffers.splice(0)) {
      kept.numFreeBuffers--;
      kept.numBytesAllocated -= buffer.size;
      buffer.destroy();
    }
  }
};

/** With WebGL: wait until the graphics chip has done what it was told. What waits in its queue needs memory, too. */
export const oldGraphicsRest = (tf) => async () => {
  const last = tf.tidy(() => tf.zeros([32, 32]).add(1));
  await last.data();
  last.dispose();
};
