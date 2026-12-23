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
const PEDALS = 2; // the model also follows the two pedals
const TARGETS = [-64, -67, ...Array.from({ length: KEYS }, (_, i) => LOW_KEY + i)];
const PICKS = 256; // rows are fetched in blocks of this many, so shapes repeat

/**
 * @param {any} tf TensorFlow.js
 * @param {Record<string, {data:Float32Array, shape:number[]}>} w weights by name
 */
export function createNetwork(tf, w) {
  const T = (name, shape = w[name].shape) => tf.tensor(w[name].data, shape, 'float32');
  const linear = (name) => ({ m: T(`${name}.weight`), b: T(`${name}.bias`) });
  const apply = (x, { m, b }) => tf.fused.matMul({ a: x, b: m, bias: b });
  const gelu = (x) => x.mul(x.mul(Math.SQRT1_2).erf().add(1)).mul(0.5);

  const conv = (name) => ({ filter: T(`${name}.weight`), bias: T(`${name}.bias`) });
  const input = conv('inputConv');
  const down = [1, 5, 9, 13].map((i, k) => ({
    ...conv(`downConv.${i}`),
    strides: [[2, 1], [2, 2], [2, 2], [1, 1]][k],
    scale: T(`downConv.${i + 1}.weight`),
    shift: T(`downConv.${i + 1}.bias`),
  }));
  /** Group normalisation: 4 groups of channels, each over the whole picture. */
  const groupNorm = (x, { scale, shift }) => {
    const [, h, f, c] = x.shape;
    const y = x.reshape([h * f, 4, c / 4]);
    const mean = y.mean([0, 2], true);
    const variance = y.sub(mean).square().mean([0, 2], true);
    return y.sub(mean).mul(variance.add(1e-5).rsqrt()).reshape([1, h, f, c]).mul(scale).add(shift);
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
    return apply(gelu(apply(tf.tensor2d(z, [coords.length, out]), mid)), end);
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
  const attend = (x, from, layer, groups, size) => tf.tidy(() => {
    const heads = (y, m) => y.matMul(m).reshape([groups, size, HEADS, HEAD]).transpose([0, 2, 1, 3]).reshape([groups * HEADS, size, HEAD]);
    const share = heads(rms(x), layer.q).matMul(heads(from, layer.k), false, true).mul(1 / Math.sqrt(HEAD)).softmax();
    const got = share.matMul(heads(from, layer.v)).reshape([groups, HEADS, size, HEAD]).transpose([0, 2, 1, 3]).reshape([groups * size, SIZE]);
    return x.add(apply(got, layer.out).mul(layer.scaleA));
  });
  const think = (x, layer) => tf.tidy(() => x.add(apply(gelu(apply(rms(x), layer.wide)), layer.narrow).mul(layer.scaleF)));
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

  return {
    /**
     * @param {Float32Array} features frames x BANDS x WINDOWS
     * @param {number} frames
     * @returns {any} what it makes of each key at each frame: (KEYS * frames) x SIZE. Dispose it.
     */
    listen(features, frames) {
      let h = tf.tidy(() => {
        let x = tf.conv2d(tf.tensor4d(features, [1, frames, BANDS, WINDOWS]), input.filter, 1, pad1).add(input.bias).add(bandPosition);
        x = x.pad([[0, 0], [4, 3], [2, 1], [0, 0]]);
        down.forEach((d, i) => {
          x = groupNorm(tf.conv2d(x, d.filter, d.strides, pad1).add(d.bias), d);
          if (i < 3) x = gelu(x);
        });
        return x.pad([[0, 0], [1, 0], [1, 0], [0, 0]]); // one more step and column, to sum up in
      });
      const [, steps, cols] = h.shape;
      const all = cols + TARGETS.length;
      const { seen, asked } = placesFor(steps, cols);
      const step = (f) => {
        const next = f(h);
        h.dispose();
        h = next;
      };
      step((x) => tf.tidy(() => tf.concat([x.reshape([steps * cols, SIZE]).add(seen).reshape([steps, cols, SIZE]), asked.reshape([steps, TARGETS.length, SIZE])], 1).reshape([steps * all, SIZE])));
      for (const [across, along] of layers) {
        const from = swap(h, steps, all);
        step((x) => attend(x, x, across, steps, all));
        step((x) => think(x, across));
        step((x) => swap(x, steps, all));
        step((x) => attend(x, from, along, all, steps));
        from.dispose();
        step((x) => think(x, along));
        step((x) => swap(x, all, steps));
      }
      const rows = tf.tidy(() =>
        h.reshape([steps, all, SIZE]).slice([1, cols + PEDALS, 0], [steps - 1, KEYS, SIZE]).transpose([1, 0, 2])
          .reshape([KEYS * (steps - 1), SIZE]).matMul(upsample).reshape([KEYS * (steps - 1) * PATCH, SIZE]).add(upsampleBias)
          .reshape([KEYS, (steps - 1) * PATCH, SIZE]).slice([0, 0, 0], [KEYS, frames, SIZE]).reshape([KEYS * frames, SIZE]));
      h.dispose();
      return rows;
    },
    /**
     * The scores of some keys: count x frames x frames numbers (key, last frame,
     * first frame). All keys at once would be 42 million numbers, too many for
     * smaller graphics cards.
     */
    async scores(rows, frames, key, count) {
      const y = tf.tidy(() => {
        const x = apply(rows.slice([key * frames, 0], [count * frames, SIZE]), scorer).reshape([count, frames, 2 * SIZE + 1]);
        const q = x.slice([0, 0, 0], [-1, -1, SIZE]);
        const k = x.slice([0, 0, SIZE], [-1, -1, SIZE]);
        const own = x.slice([0, 0, 2 * SIZE], [-1, -1, 1]);
        const at = tf.range(0, frames, 1, 'float32');
        const length = at.reshape([1, frames, 1]).sub(at.reshape([1, 1, frames])).abs();
        return q.matMul(k, false, true).mul(1 / Math.sqrt(SIZE)).mul(length).add(own.mul(tf.eye(frames).expandDims(0)));
      });
      const data = await y.data();
      y.dispose();
      return data;
    },
    /** Some rows of `rows`, in plain numbers. */
    async pick(rows, indices) {
      const out = new Float32Array(indices.length * SIZE);
      for (let i = 0; i < indices.length; i += PICKS) {
        const block = new Int32Array(PICKS);
        block.set(indices.slice(i, i + PICKS));
        const got = tf.tidy(() => rows.gather(tf.tensor1d(block, 'int32')));
        const data = await got.data();
        got.dispose();
        out.set(data.subarray(0, Math.min(PICKS, indices.length - i) * SIZE), i * SIZE);
      }
      return out;
    },
  };
}
