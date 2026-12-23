// The trained chord network (chord-model.json and .bin), loaded once.
import { createChordNet } from './chord-net.js';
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
    const get = async (name) => {
      const r = await fetch(new URL(name, import.meta.url));
      if (!r.ok) throw new Error(`The chord model did not load (${r.status})`);
      return r;
    };
    const [index, buffer] = await Promise.all([get('./chord-model.json').then((r) => r.json()), get('./chord-model.bin').then((r) => r.arrayBuffer())]);
    return unpackChordNet(index, buffer);
  })();
  loading.catch(() => (loading = undefined)); // allow a retry
  return loading;
}
