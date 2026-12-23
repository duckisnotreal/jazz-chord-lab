// The model's weights: one index (JSON) and one binary file, stored as 16-bit
// floats to halve the download.

const EXP = new Float64Array(32).map((_, e) => (e === 0 ? 2 ** -24 : 2 ** (e - 25)));

/** 16-bit floats to 32-bit ones. */
export function fromHalf(half) {
  const out = new Float32Array(half.length);
  for (let i = 0; i < half.length; i++) {
    const h = half[i];
    const e = (h >> 10) & 31;
    const v = (e === 0 ? h & 1023 : (h & 1023) + 1024) * EXP[e];
    out[i] = h & 0x8000 ? -v : v;
  }
  return out;
}

/**
 * @param {{type:string, weights:{name:string, shape:number[], at:number}[]}} index
 * @param {ArrayBuffer} buffer
 * @returns {Record<string, {data:Float32Array, shape:number[]}>}
 */
export function unpackWeights(index, buffer) {
  const half = index.type === 'f16';
  return Object.fromEntries(index.weights.map(({ name, shape, at }) => {
    const n = shape.reduce((a, b) => a * b, 1);
    return [name, { shape, data: half ? fromHalf(new Uint16Array(buffer, at, n)) : new Float32Array(buffer, at, n) }];
  }));
}
