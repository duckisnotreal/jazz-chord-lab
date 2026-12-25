// A trained small network (its .json and .bin), loaded once.
import { download } from '../hear/download.js';
import { fromHalf } from '../hear/weights.js';

/** @param {{width:number, tensors:[string, number, number][]}} index names, places and sizes of the tensors */
export function unpackModel({ width, tensors }, buffer) {
  const half = new Uint16Array(buffer);
  return { width, tensors: Object.fromEntries(tensors.map(([name, at, size]) => [name, fromHalf(half.subarray(at, at + size))])) };
}

/**
 * @param {URL} at the address of the files, without .json and .bin
 * @param {(model:{width:number, tensors:Record<string, Float32Array>})=>T} create
 * @returns {()=>Promise<T>}
 * @template T
 */
export function modelLoader(at, create) {
  let loading;
  return () => {
    loading ??= (async () => {
      const [index, buffer] = await Promise.all(['.json', '.bin'].map((end) => download(new URL(at.href + end))));
      return create(unpackModel(JSON.parse(new TextDecoder().decode(index)), buffer));
    })();
    loading.catch(() => (loading = undefined)); // allow a retry
    return loading;
  };
}
