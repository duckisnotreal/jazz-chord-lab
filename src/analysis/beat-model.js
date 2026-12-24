// The trained beat network (beat-model.json and .bin), loaded once.
import { createBeatNet } from './beat-net.js';
import { download } from '../hear/download.js';
import { fromHalf } from '../hear/weights.js';

/** @param {{width:number, tensors:[string, number, number][]}} index names, places and sizes of the tensors */
export function unpackBeatNet({ width, tensors }, buffer) {
  const half = new Uint16Array(buffer);
  return createBeatNet({ width, tensors: Object.fromEntries(tensors.map(([name, at, size]) => [name, fromHalf(half.subarray(at, at + size))])) });
}

let loading;
/** @returns {Promise<any>} */
export function loadBeatNet() {
  loading ??= (async () => {
    const [index, buffer] = await Promise.all(['./beat-model.json', './beat-model.bin'].map((name) => download(new URL(name, import.meta.url))));
    return unpackBeatNet(JSON.parse(new TextDecoder().decode(index)), buffer);
  })();
  loading.catch(() => (loading = undefined)); // allow a retry
  return loading;
}
