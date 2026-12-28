// The piano model itself, on TensorFlow.js: Transkun V2 by Yujia Yan and Zhiyao
// Duan ("Scoring Time Intervals using Non-Hierarchical Transformer for Automatic
// Piano Transcription", 2024; MIT licence). It gives every possible note, from
// any frame to any later one on each of the 88 keys, a score.
import { BANDS, WINDOWS } from './features.js';

const SIZE = 256;
const HEADS = 8;
const HEAD = SIZE / HEADS;
const LAYERS = 6;
const PATCH = 8; // frames per step of the transformer
export const KEYS = 88;
export const LOW_KEY = 21;
/** The model also follows two pedals: row 0 of what it makes is the right one, which lets the strings ring; the keys come after them. */
export const PEDALS = 2;
const TARGETS = [-64, -67, ...Array.from({ length: KEYS }, (_, i) => LOW_KEY + i)];
const PICKS = 256; // rows are fetched in blocks of this many, so shapes repeat

/**
 * @param {any} tf TensorFlow.js
 * @param {Record<string, {data:Float32Array, shape:number[]}>} w weights by name
 * @param {{parts?:number, rest?:()=>Promise<void>, kernels?:import('./kernels.js').Kernels|null}} [opts] For a device with little
 *   memory. parts: do the large steps in this many parts; rest: wait here until the graphics chip has caught up. kernels: faster
 *   ways for the processor
 */
export function createNetwork(tf, w, { parts = 1, rest = async () => {}, kernels = null } = {}) {
  const T = (name, shape = w[name].shape) => tf.tensor(w[name].data, shape, 'float32');
  const linear = (name) => ({ m: T(`${name}.weight`), b: T(`${name}.bias`) });
  const apply = (x, { m, b }) => tf.fused.matMul({ a: x, b: m, bias: b });

  // One piece of music is large: 40 MB for each copy of the picture, 60 MB for what looks at what. So nothing is kept
  // longer than needed: a step lets go of what it was given ("uses up") as soon as its result is there.
  /** x goes through the steps, one after the other; uses up x. */
  const chain = (x, ...steps) => steps.reduce((now, step) => {
    const next = tf.tidy(() => step(now));
    now.dispose();
    return next;
  }, x);
  /** The numbers of x, to be used at once: on the processor they are not even copied. */
  const numbers = (x) => tf.backend().typedArrayFromHeap?.(x) ?? x.dataSync();
  /** Uses up x. */
  const gelu = (x) => {
    if (kernels) {
      const done = tf.tensor(kernels.gelu(numbers(x)), x.shape, 'float32');
      x.dispose();
      return done;
    }
    const share = chain(x.mul(Math.SQRT1_2), (y) => y.erf(), (y) => y.add(1), (y) => y.mul(0.5));
    const out = x.mul(share);
    share.dispose();
    x.dispose();
    return out;
  };
  /** `work` on groups of rows, a part at a time: rows = groups * size. It gets what cuts its part out of x. */
  const inParts = (groups, size, work) => {
    const each = Math.ceil(groups / parts);
    const done = [];
    for (let at = 0; at < groups; at += each) {
      const n = Math.min(each, groups - at);
      done.push(work((x) => x.slice([at * size, 0], [n * size, -1]), n));
    }
    if (done.length === 1) return done[0];
    const all = tf.concat(done, 0);
    tf.dispose(done);
    return all;
  };

  const conv = (name) => ({ filter: T(`${name}.weight`), bias: T(`${name}.bias`) });
  const input = conv('inputConv');
  const down = [1, 5, 9, 13].map((i, k) => ({
    ...conv(`downConv.${i}`),
    strides: [[2, 1], [2, 2], [2, 2], [1, 1]][k],
    scale: T(`downConv.${i + 1}.weight`),
    shift: T(`downConv.${i + 1}.bias`),
  }));
  /** Group normalisation: 4 groups of channels, each over the whole picture. Uses up x. */
  const groupNorm = (x, { scale, shift }) => {
    const [, h, f, c] = x.shape;
    const [mean, variance] = tf.tidy(() => {
      const y = x.reshape([h * f, 4, c / 4]);
      const mid = y.mean(2).mean(0).reshape([1, 4, 1]);
      const spread = chain(tf.squaredDifference(y, mid), (z) => z.mean(2)).mean(0).reshape([1, 4, 1]);
      return [mid, spread].map((v) => v.tile([1, 1, c / 4]).reshape([c]));
    });
    const out = tf.batchNorm(x, mean, variance, shift, scale, 1e-5);
    tf.dispose([x, mean, variance]);
    return out;
  };
  const pad1 = [[0, 0], [1, 1], [1, 1], [0, 0]];

  /** Where each token is, as the model learned to see it. */
  const position = (name, coords) => tf.tidy(() => {
    const m = w[`${name}.proj.weight`].data; // dims x out
    const b = w[`${name}.proj.bias`].data;
    const out = b.length;
    const dims = coords[0].length;
    const z = new Float32Array(coords.length * out);
    coords.forEach((c, i) => {
      for (let j = 0; j < out; j++) {
        let phi = b[j];
        for (let d = 0; d < dims; d++) phi += c[d] * m[d * out + j];
        z[i * out + j] = Math.cos(phi) / Math.sqrt(out / 2);
      }
    });
    const mid = linear(`${name}.mlp.0`);
    const end = linear(`${name}.mlp.3`);
    const known = tf.tensor2d(z, [coords.length, out]);
    return inParts(coords.length, 1, (part) => chain(gelu(chain(part(known), (x) => apply(x, mid))), (x) => apply(x, end)));
  });
  const bandPosition = position('posEmbedBuilder', Array.from({ length: BANDS }, (_, f) => [f]));

  const layers = Array.from({ length: LAYERS }, (_, i) =>
    ['F', 'T'].map((axis) => {
      const a = `encoderLayers.${i}.mhaBlock${axis}`;
      const f = `encoderLayers.${i}.fnnBlock${axis}`;
      return {
        q: T(`${a}.module.q_proj_weight`), k: T(`${a}.module.k_proj_weight`), v: T(`${a}.module.v_proj_weight`),
        out: linear(`${a}.module.out_proj`), scaleA: T(`${a}.scale`),
        wide: linear(`${f}.module.0`), narrow: linear(`${f}.module.3`), scaleF: T(`${f}.scale`),
      };
    }),
  );
  const rms = (x) => x.mul(x.square().mean(-1, true).add(1e-6).rsqrt());
  /** Each token of x looks at its group in `from` (what the layer was given): groups * size rows. */
  const attend = (x, from, layer, groups, size) => inParts(groups, size, (part, n) => tf.tidy(() => {
    const heads = (y) => y.reshape([n, size, HEADS, HEAD]).transpose([0, 2, 1, 3]).reshape([n * HEADS, size, HEAD]);
    const seen = part(from);
    const own = part(x);
    const together = (got) => own.add(chain(got, (y) => apply(y, layer.out), (y) => y.mul(layer.scaleA)));
    if (kernels) {
      const three = [chain(rms(own), (y) => y.matMul(layer.q)), seen.matMul(layer.k), seen.matMul(layer.v)];
      return together(tf.tensor(kernels.attend(...three.map(numbers), n, size), [n * size, SIZE], 'float32'));
    }
    const query = chain(rms(own), (y) => y.matMul(layer.q), heads, (y) => y.mul(1 / Math.sqrt(HEAD)));
    const key = chain(seen.matMul(layer.k), heads);
    const share = chain(query.matMul(key, false, true), (y) => y.softmax());
    tf.dispose([query, key]);
    const value = chain(seen.matMul(layer.v), heads);
    const got = share.matMul(value);
    tf.dispose([share, value]);
    return together(chain(got, (y) => y.reshape([n, HEADS, size, HEAD]).transpose([0, 2, 1, 3]).reshape([n * size, SIZE])));
  }));
  const think = (x, layer) => inParts(x.shape[0], 1, (part) => tf.tidy(() => {
    const own = part(x);
    return own.add(chain(gelu(chain(rms(own), (y) => apply(y, layer.wide))), (y) => apply(y, layer.narrow), (y) => y.mul(layer.scaleF)));
  }));
  const swap = (x, a, b) => tf.tidy(() => x.reshape([a, b, SIZE]).transpose([1, 0, 2]).reshape([a * b, SIZE]));

  const upsample = T('upConv1dSkip.weight'); // SIZE x (PATCH * SIZE)
  const upsampleBias = T('upConv1dSkip.bias');
  const scorer = linear('scorer');

  const places = new Map();
  /** Positions of all tokens for a number of time steps and band steps. */
  function placesFor(steps, cols) {
    const id = `${steps} ${cols}`;
    if (!places.has(id)) {
      const seen = [];
      const asked = [];
      for (let t = 0; t < steps; t++) for (let f = 0; f < cols; f++) seen.push([t, f]);
      for (let t = 0; t < steps; t++) for (const p of TARGETS) asked.push([t, p]);
      places.set(id, { seen: position('posEmbedBuilderAttnTF', seen), asked: position('posEmbedBuilderAttnTE', asked) });
    }
    return places.get(id);
  }

  /** Each step stands for PATCH frames. count * steps rows in, count * steps * PATCH rows out. */
  const unfold = (x) => x.matMul(upsample).reshape([-1, SIZE]).add(upsampleBias);

  /**
   * How well each row of q fits each row of k, key by key. The processor multiplies two whole tables many times faster than a
   * pile of them.
   */
  const everyPair = (q, k) => {
    if (tf.getBackend() !== 'wasm') return q.matMul(k, false, true);
    const [count, frames] = q.shape;
    return tf.stack(Array.from({ length: count }, (_, i) => {
      const [one, other] = [q, k].map((x) => x.slice([i, 0, 0], [1, frames, SIZE]).reshape([frames, SIZE]));
      return one.matMul(other.transpose());
    }));
  };

  return {
    /**
     * @param {Float32Array} features frames x BANDS x WINDOWS
     * @param {number} frames
     * @param {() => boolean | Promise<boolean>} [shouldStop] asked between the layers
     * @returns {Promise<any>} what it makes of each pedal and key at each step: PEDALS + KEYS x steps x SIZE. Dispose it. null when stopped
     */
    async listen(features, frames, shouldStop = () => false) {
      let h = chain(tf.tensor4d(features, [1, frames, BANDS, WINDOWS]),
        (x) => tf.fused.conv2d({ x, filter: input.filter, strides: 1, pad: pad1, bias: input.bias }),
        (x) => x.add(bandPosition),
        (x) => x.pad([[0, 0], [4, 3], [2, 1], [0, 0]]));
      try {
        for (const [i, d] of down.entries()) {
          h = groupNorm(chain(h, (x) => tf.fused.conv2d({ x, filter: d.filter, strides: d.strides, pad: pad1, bias: d.bias })), d);
          if (i < 3) h = gelu(h);
          await rest();
        }
        h = chain(h, (x) => x.pad([[0, 0], [1, 0], [1, 0], [0, 0]])); // one more step and column, to sum up in
        const [, steps, cols] = h.shape;
        const all = cols + TARGETS.length;
        const { seen, asked } = placesFor(steps, cols);
        await rest();
        h = chain(h, (x) => tf.concat([x.reshape([steps * cols, SIZE]).add(seen).reshape([steps, cols, SIZE]), asked.reshape([steps, TARGETS.length, SIZE])], 1).reshape([steps * all, SIZE]));
        for (const [across, along] of layers) {
          if (await shouldStop()) {
            h.dispose();
            return null;
          }
          const from = swap(h, steps, all);
          h = chain(h, (x) => attend(x, x, across, steps, all), (x) => think(x, across), (x) => swap(x, steps, all));
          await rest();
          h = chain(h, (x) => attend(x, from, along, all, steps));
          from.dispose();
          h = chain(h, (x) => think(x, along), (x) => swap(x, all, steps));
          await rest();
        }
        return chain(h, (x) => x.reshape([steps, all, SIZE]).slice([1, cols, 0], [steps - 1, TARGETS.length, SIZE]).transpose([1, 0, 2]));
      } catch (err) {
        if (!h.isDisposed) h.dispose();
        throw err;
      }
    },
    /**
     * The scores of some rows: count x frames x frames numbers (row, last frame,
     * first frame). All keys at once would be 42 million numbers, too many for
     * smaller graphics cards.
     */
    async scores(heard, frames, row, count) {
      const y = tf.tidy(() => {
        const x = chain(heard.slice([row, 0, 0], [count, -1, SIZE]).reshape([-1, SIZE]), unfold,
          (z) => z.reshape([count, -1, SIZE]).slice([0, 0, 0], [count, frames, SIZE]).reshape([count * frames, SIZE]),
          (z) => apply(z, scorer).reshape([count, frames, 2 * SIZE + 1]));
        const q = chain(x.slice([0, 0, 0], [-1, -1, SIZE]), (z) => z.mul(1 / Math.sqrt(SIZE)));
        const k = x.slice([0, 0, SIZE], [-1, -1, SIZE]);
        const own = x.slice([0, 0, 2 * SIZE], [-1, -1, 1]);
        x.dispose();
        const at = tf.range(0, frames, 1, 'float32');
        const length = at.reshape([1, frames, 1]).sub(at.reshape([1, 1, frames])).abs();
        const long = chain(everyPair(q, k), (z) => z.mul(length));
        tf.dispose([q, k]);
        return long.add(own.mul(tf.eye(frames).expandDims(0)));
      });
      const data = await y.data();
      y.dispose();
      return data;
    },
    /** What it makes of some moments, in plain numbers. @param {number[]} indices row * frames + frame */
    async pick(heard, frames, indices) {
      const out = new Float32Array(indices.length * SIZE);
      const steps = heard.shape[1];
      for (let i = 0; i < indices.length; i += PICKS) {
        const step = new Int32Array(PICKS);
        const inside = Int32Array.from({ length: PICKS }, (_, j) => j * PATCH);
        indices.slice(i, i + PICKS).forEach((at, j) => {
          const frame = at % frames;
          step[j] = Math.floor(at / frames) * steps + Math.floor(frame / PATCH);
          inside[j] += frame % PATCH;
        });
        const got = tf.tidy(() => unfold(heard.reshape([TARGETS.length * steps, SIZE]).gather(tf.tensor1d(step, 'int32'))).gather(tf.tensor1d(inside, 'int32')));
        const data = await got.data();
        got.dispose();
        out.set(data.subarray(0, Math.min(PICKS, indices.length - i) * SIZE), i * SIZE);
      }
      return out;
    },
  };
}
