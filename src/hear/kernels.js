// Two steps of the piano model that TensorFlow.js does slowly on a processor: a few lines of WebAssembly with vector
// instructions do them many times faster (scripts/kernels.c). Without them everything works as before, only later.
const SIZE = 256; // numbers in a row, in 8 heads

/** @typedef {{attend:(q:Float32Array, k:Float32Array, v:Float32Array, groups:number, size:number) => Float32Array, gelu:(x:Float32Array) => Float32Array}} Kernels */

/** @param {BufferSource|Promise<BufferSource>} [code] the program, when it need not be fetched @returns {Promise<Kernels|null>} null: not here */
export async function loadKernels(code = fetch(new URL('./kernels.wasm', import.meta.url)).then((r) => r.arrayBuffer())) {
  try {
    const { instance } = await WebAssembly.instantiate(await code);
    const { memory, input, output, most, attend, gelu } = /** @type {any} */ (instance.exports);
    const room = most() * SIZE;
    const [one, two, three] = [0, 1, 2].map((i) => new Float32Array(memory.buffer, input(i), room));
    const made = new Float32Array(memory.buffer, output(), room);
    return {
      /** Each row looks at all rows of its group, with 8 heads; the tables are groups * size rows of SIZE. */
      attend(q, k, v, groups, size) {
        if (size > most()) throw new Error('A group is too large');
        const out = new Float32Array(groups * size * SIZE);
        const each = size * SIZE;
        for (let at = 0; at < out.length; at += each) {
          one.set(q.subarray(at, at + each));
          two.set(k.subarray(at, at + each));
          three.set(v.subarray(at, at + each));
          attend(size);
          out.set(made.subarray(0, each), at);
        }
        return out;
      },
      gelu(x) {
        const out = new Float32Array(x.length);
        for (let at = 0; at < x.length; at += room) {
          const part = x.subarray(at, at + room);
          one.set(part);
          gelu(part.length);
          out.set(made.subarray(0, part.length), at);
        }
        return out;
      },
    };
  } catch {
    return null; // an old browser
  }
}
