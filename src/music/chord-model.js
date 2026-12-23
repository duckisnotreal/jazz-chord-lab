// The trained chord network (chord-model.json and .bin), loaded once.
import { createChordNet } from './chord-net.js';
import { download } from '../hear/download.js';
import { fromHalf } from '../hear/weights.js';

/** @param {{types:string[], width:number, tensors:[string, number, number][]}} index names, places and sizes of the tensors */
export function unpackChordNet({ types, width, tensors }, buffer) {
  const half = new Uint16Array(buffer);
  return createChordNet({ types, width, tensors: Object.fromEntries(tensors.map(([name, at, size]) => [name, fromHalf(half.subarray(at, at + size))])) });
}

let loading;
/** @returns {Promise<any>} */
export function loadChordNet() {
  loading ??= (async () => {
    const [index, buffer] = await Promise.all(['./chord-model.json', './chord-model.bin'].map((name) => download(new URL(name, import.meta.url))));
    return unpackChordNet(JSON.parse(new TextDecoder().decode(index)), buffer);
  })();
  loading.catch(() => (loading = undefined)); // allow a retry
  return loading;
}
