// Takes a recording apart: the bass, the voice, and the rest without them and without the drums, which is the piano when
// there is one. This is Hybrid Transformer Demucs (Meta, MIT), converted by scripts/convert-demucs.py. It hears eight
// seconds at a time in two ways: as a picture of all tones, and as the sound itself; in the middle the two tell each other
// what they found.
import { createFft } from '../audio/echo.js';

const SEGMENT = 343980; // samples at 44100 Hz that it hears at once
const WINDOW = 4096;
const HOP = 1024;
const BINS = 2048;
const FRAMES = 336;
const BEFORE = 1536; // samples that the first window begins before the sound
const LEVELS = 4;
const LAYERS = 5;
const HEADS = 8;
const WIDTH = 512;
const EPS = 1e-5;
const AT_ONCE = 2.5e6; // numbers that go through a row of steps at the same time
const EMBEDDING = 2; // how much the names of the tones count
export const PARTS = ['rest', 'bass', 'voice'];

/** @typedef {Record<string, {data:Float32Array, shape:number[]}>} Weights */

/** The places in a picture of `rows` tones and `columns` moments, moment by moment. */
function placesInPicture(rows, columns) {
  const half = WIDTH / 2;
  const out = new Float32Array(rows * columns * WIDTH);
  for (let t = 0, at = 0; t < columns; t++) {
    for (let f = 0; f < rows; f++, at += WIDTH) {
      for (let k = 0; k < half; k += 2) {
        const pace = Math.exp((-k * Math.log(10000)) / half);
        out[at + k] = Math.sin(t * pace);
        out[at + k + 1] = Math.cos(t * pace);
        out[at + half + k] = Math.sin(f * pace);
        out[at + half + k + 1] = Math.cos(f * pace);
      }
    }
  }
  return out;
}
/** The places in the sound. */
function placesInSound(moments) {
  const half = WIDTH / 2;
  const out = new Float32Array(moments * WIDTH);
  for (let t = 0; t < moments; t++) {
    for (let k = 0; k < half; k++) {
      const phase = t / 10000 ** (k / (half - 1));
      out[t * WIDTH + k] = Math.cos(phase);
      out[t * WIDTH + half + k] = Math.sin(phase);
    }
  }
  return out;
}

/**
 * @param {any} tf TensorFlow.js
 * @param {Weights} weights
 * @param {{heads?:number}} [opts] heads: so many are worked out at once; fewer need less memory
 */
export function createNetwork(tf, weights, { heads = HEADS } = {}) {
  const w = Object.fromEntries(Object.entries(weights).map(([name, { data, shape }]) => [name, tf.tensor(data, shape)]));
  /** One step after the other; what is in between is thrown away at once, x stays. */
  const chain = (x, ...steps) => {
    let y = x;
    for (const step of steps) {
      const z = step(y);
      if (y !== x) y.dispose();
      y = z;
    }
    return y;
  };
  const gelu = (x) => {
    const share = chain(x, (y) => y.mul(Math.SQRT1_2), (y) => y.erf(), (y) => y.add(1), (y) => y.mul(0.5));
    const out = x.mul(share);
    share.dispose();
    return out;
  };
  const gated = (x) => {
    const [a, b] = tf.split(x, 2, 3);
    const open = b.sigmoid();
    b.dispose();
    const out = a.mul(open);
    a.dispose();
    open.dispose();
    return out;
  };
  /** Every tensor is [1, tones, moments, channels]; the sound itself has one row. */
  const conv = (x, name, strides = [1, 1], pad = [0, 0], dilations = [1, 1]) => chain(x,
    ...(pad[0] || pad[1] ? [(y) => tf.pad(y, [[0, 0], [pad[0], pad[0]], [pad[1], pad[1]], [0, 0]])] : []),
    (y) => tf.conv2d(y, w[`${name}.weight`], strides, 'valid', 'NHWC', dilations),
    (y) => y.add(w[`${name}.bias`]));
  /** Evened over some axes, then scaled. */
  const even = (x, axes, name) => {
    const [mean, wide] = tf.tidy(() => {
      const mean = x.mean(axes, true);
      return [mean, x.sub(mean).square().mean(axes, true).add(EPS).sqrt()];
    });
    const out = chain(x, (y) => y.sub(mean), (y) => y.div(wide), (y) => y.mul(w[`${name}.weight`]), (y) => y.add(w[`${name}.bias`]));
    mean.dispose();
    wide.dispose();
    return out;
  };
  const evened = (x, name) => even(x, [2, 3], name); // each row by itself
  const branches = (x, name) => chain(x, ...[0, 1].map((d) => (x) => {
    const at = `${name}.dconv.layers.${d}`;
    const wide = 2 ** d;
    const more = chain(x,
      (y) => conv(y, `${at}.0`, [1, 1], [0, wide], [1, wide]), (y) => evened(y, `${at}.1`), gelu,
      (y) => conv(y, `${at}.3`), (y) => evened(y, `${at}.4`), gated, (y) => y.mul(w[`${at}.6.scale`]));
    const out = x.add(more);
    more.dispose();
    return out;
  }));
  /** Some rows after the other: they do not know of each other. around: rows on each side that a step needs as well. */
  const byRows = (x, around, work) => {
    const rows = x.shape[1] - 2 * around;
    const each = Math.ceil(rows / Math.ceil((x.shape[1] * x.shape[2] * x.shape[3]) / AT_ONCE));
    if (each >= rows) return work(x);
    const out = [];
    for (let from = 0; from < rows; from += each) {
      const some = tf.slice(x, [0, from, 0, 0], [1, Math.min(each, rows - from) + 2 * around, -1, -1]);
      out.push(work(some));
      some.dispose();
    }
    const all = tf.concat(out, 1);
    out.forEach((y) => y.dispose());
    return all;
  };
  const encode = (x, name, inSound) => chain(x,
    ...(inSound && x.shape[2] % 4 ? [(y) => tf.pad(y, [[0, 0], [0, 0], [0, 4 - (x.shape[2] % 4)], [0, 0]])] : []),
    (y) => conv(y, `${name}.conv`, inSound ? [1, 4] : [4, 1], inSound ? [0, 2] : [2, 0]),
    (y) => byRows(y, 0, (some) => chain(some, gelu, (z) => branches(z, name), (z) => conv(z, `${name}.rewrite`), gated)));
  const decode = (x, skip, name, length, last) => {
    const inSound = length !== undefined;
    const table = w[`${name}.conv_tr.weight`];
    return chain(x,
      (y) => y.add(skip),
      ...(inSound ? [] : [(y) => tf.pad(y, [[0, 0], [1, 1], [0, 0], [0, 0]])]),
      (y) => byRows(y, inSound ? 0 : 1, (some) => chain(some, (z) => conv(z, `${name}.rewrite`, [1, 1], [0, 1]), gated, (z) => branches(z, name))),
      (y) => {
        const [, rows, moments] = y.shape;
        const size = inSound ? [1, 1, 4 * moments + 4, table.shape[2]] : [1, 4 * rows + 4, moments, table.shape[2]];
        return tf.conv2dTranspose(y, table, size, inSound ? [1, 4] : [4, 1], 'valid');
      },
      (y) => (inSound ? tf.slice(y, [0, 0, 2, 0], [1, 1, length, -1]) : tf.slice(y, [0, 2, 0, 0], [1, y.shape[1] - 4, -1, -1])),
      (y) => y.add(w[`${name}.conv_tr.bias`]),
      ...(last ? [] : [gelu]));
  };

  // In the middle: a list of places, [places, WIDTH].
  const layerNorm = (x, name) => even(x, [1], name);
  const dense = (x, name) => chain(x, (y) => y.matMul(w[`${name}.weight`]), (y) => y.add(w[`${name}.bias`]));
  const attend = (x, to, name) => {
    const one = WIDTH / HEADS;
    const project = (y, i) => tf.tidy(() => y.matMul(w[`${name}.in_proj_weight`].slice([0, i * WIDTH], [WIDTH, WIDTH])).add(w[`${name}.in_proj_bias`].slice(i * WIDTH, WIDTH)).reshape([-1, HEADS, one]).transpose([1, 0, 2]));
    const qkv = [project(x, 0), project(to, 1), project(to, 2)];
    const out = [];
    for (let h = 0; h < HEADS; h += heads) {
      const [q, k, v] = qkv.map((y) => y.slice([h, 0, 0], [Math.min(heads, HEADS - h), -1, -1]));
      out.push(chain(q, (y) => y.matMul(k, false, true), (y) => y.div(Math.sqrt(one)), (y) => y.softmax(), (y) => y.matMul(v)));
      [q, k, v].forEach((y) => y.dispose());
    }
    qkv.forEach((y) => y.dispose());
    const seen = tf.tidy(() => tf.concat(out, 0).transpose([1, 0, 2]).reshape([-1, WIDTH]));
    out.forEach((y) => y.dispose());
    const all = dense(seen, `${name}.out_proj`);
    seen.dispose();
    return all;
  };
  const layer = (x, other, name) => {
    const a = layerNorm(x, `${name}.norm1`);
    const b = other ? layerNorm(other, `${name}.norm2`) : a;
    const y = chain(a, (z) => attend(z, b, `${name}.${other ? 'cross' : 'self'}_attn`), (z) => z.mul(w[`${name}.gamma_1.scale`]));
    a.dispose();
    if (other) b.dispose();
    const mid = x.add(y);
    y.dispose();
    const more = chain(mid, (z) => layerNorm(z, `${name}.${other ? 'norm3' : 'norm2'}`), (z) => dense(z, `${name}.linear1`), gelu, (z) => dense(z, `${name}.linear2`), (z) => z.mul(w[`${name}.gamma_2.scale`]));
    const out = mid.add(more);
    mid.dispose();
    more.dispose();
    const evenly = even(out, [0, 1], `${name}.norm_out`);
    out.dispose();
    return evenly;
  };

  return {
    /**
     * @param {Float32Array} picture [BINS, FRAMES, 2], evened out
     * @param {Float32Array} sound SEGMENT samples, evened out
     * @param {()=>Promise<void>} [rest] called now and then: the graphics chip gives its memory back
     * @returns {Promise<{picture:Float32Array, sound:Float32Array}>} [BINS, FRAMES, 2 for each part], [SEGMENT, one for each part]
     */
    async hear(picture, sound, rest = async () => {}) {
      const saved = [];
      const kept = new Set();
      const keep = (x) => (kept.add(x), x);
      const drop = (...list) => list.forEach((x) => kept.delete(x) && x.dispose());
      try {
        let x = keep(tf.tensor(picture, [1, BINS, FRAMES, 2]));
        let y = keep(tf.tensor(sound, [1, 1, SEGMENT, 1]));
        for (let i = 0; i < LEVELS; i++) {
          const length = y.shape[2];
          const a = keep(tf.tidy(() => {
            const seen = encode(x, `encoder.${i}`, false);
            return i ? seen : seen.add(w['freq_emb.embedding.weight'].mul(EMBEDDING).expandDims(1).expandDims(0));
          }));
          const b = keep(encode(y, `tencoder.${i}`, true));
          if (i === 0) drop(x, y);
          saved.push({ x: a, y: b, length });
          [x, y] = [a, b];
          await rest();
        }
        const [, rows, columns] = x.shape;
        const moments = y.shape[2];
        let one = keep(tf.tidy(() => layerNorm(conv(x, 'channel_upsampler').transpose([0, 2, 1, 3]).reshape([-1, WIDTH]), 'crosstransformer.norm_in').add(tf.tensor(placesInPicture(rows, columns), [rows * columns, WIDTH]))));
        let two = keep(tf.tidy(() => layerNorm(conv(y, 'channel_upsampler_t').reshape([-1, WIDTH]), 'crosstransformer.norm_in_t').add(tf.tensor(placesInSound(moments), [moments, WIDTH]))));
        for (let i = 0; i < LAYERS; i++) {
          const across = i % 2 === 1;
          const a = keep(layer(one, across ? two : null, `crosstransformer.layers.${i}`));
          const b = keep(layer(two, across ? one : null, `crosstransformer.layers_t.${i}`));
          drop(one, two);
          [one, two] = [a, b];
          await rest();
        }
        x = keep(tf.tidy(() => conv(one.reshape([1, columns, rows, WIDTH]).transpose([0, 2, 1, 3]), 'channel_downsampler')));
        y = keep(tf.tidy(() => conv(two.reshape([1, 1, moments, WIDTH]), 'channel_downsampler_t')));
        drop(one, two);
        for (let i = 0; i < LEVELS; i++) {
          const skip = saved.pop();
          const a = keep(decode(x, skip.x, `decoder.${i}`, undefined, i === LEVELS - 1));
          const b = keep(decode(y, skip.y, `tdecoder.${i}`, skip.length, i === LEVELS - 1));
          drop(x, y, skip.x, skip.y);
          [x, y] = [a, b];
          await rest();
        }
        return { picture: await x.data(), sound: await y.data() };
      } finally {
        for (const x of kept) x.dispose();
      }
    },
    dispose() {
      for (const x of Object.values(w)) x.dispose();
    },
  };
}

const hann = Float32Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
const EVEN = Math.sqrt(WINDOW);
const OVERLAP = 1.5; // what four windows, each used twice, add up to

/** Mean and spread. */
function spread(x) {
  let sum = 0;
  for (const v of x) sum += v;
  const mean = sum / x.length;
  let squares = 0;
  for (const v of x) squares += (v - mean) ** 2;
  return { mean, wide: Math.sqrt(squares / x.length) };
}
const evenly = (x, { mean, wide }) => x.map((v) => (v - mean) / (EPS + wide));

/** A segment as a picture of its tones, [BINS, FRAMES, 2]. */
function pictureOf(sound, fft) {
  const out = new Float32Array(BINS * FRAMES * 2);
  const [re, im] = [new Float32Array(WINDOW), new Float32Array(WINDOW)];
  const at = (i) => (i < 0 ? sound[-i] : i >= sound.length ? sound[2 * sound.length - 2 - i] : sound[i]); // mirrored at its ends
  for (let t = 0; t < FRAMES; t++) {
    const from = t * HOP - BEFORE;
    for (let i = 0; i < WINDOW; i++) re[i] = hann[i] * at(from + i);
    im.fill(0);
    fft(re, im);
    for (let k = 0; k < BINS; k++) {
      out[2 * (k * FRAMES + t)] = re[k] / EVEN;
      out[2 * (k * FRAMES + t) + 1] = im[k] / EVEN;
    }
  }
  return out;
}

/** The way back, for one part, added to `out`. */
function addSound(out, picture, part, { mean, wide }, fft) {
  const [re, im] = [new Float32Array(WINDOW), new Float32Array(WINDOW)];
  const each = 2 * PARTS.length;
  for (let t = 0; t < FRAMES; t++) {
    re[BINS] = im[BINS] = 0;
    for (let k = 0; k < BINS; k++) {
      const at = (k * FRAMES + t) * each + 2 * part;
      re[k] = picture[at] * wide + mean;
      im[k] = -(picture[at + 1] * wide + mean); // the way back is the way there, with the other sign
    }
    im[0] = 0;
    for (let k = 1; k < BINS; k++) {
      re[WINDOW - k] = re[k];
      im[WINDOW - k] = -im[k];
    }
    fft(re, im);
    const from = t * HOP - BEFORE;
    for (let i = Math.max(0, -from); i < WINDOW && from + i < out.length; i++) out[from + i] += (re[i] * hann[i]) / (EVEN * OVERLAP);
  }
}

/**
 * One segment.
 * @param {ReturnType<typeof createNetwork>} network
 * @param {Float32Array} sound SEGMENT samples at 44100 Hz
 * @param {()=>Promise<void>} [rest]
 * @returns {Promise<Float32Array[]>} the PARTS
 */
export async function takeApart(network, sound, rest) {
  const fft = createFft(WINDOW);
  const picture = pictureOf(sound, fft);
  const [tones, waves] = [spread(picture), spread(sound)];
  const heard = await network.hear(evenly(picture, tones), evenly(sound, waves), rest);
  return PARTS.map((_, part) => {
    const out = Float32Array.from({ length: SEGMENT }, (_, i) => heard.sound[i * PARTS.length + part] * waves.wide + waves.mean);
    addSound(out, heard.picture, part, tones, fft);
    return out;
  });
}

const FILTER = 32; // samples on each side
const half = Float32Array.from({ length: FILTER + 1 }, (_, i) => {
  const wave = i ? Math.sin((Math.PI * i) / 2) / (Math.PI * i) : 0.5;
  return wave * (0.5 + 0.5 * Math.cos((Math.PI * i) / (FILTER + 1)));
});
/** 22050 to 44100 Hz. */
export function twice(x) {
  const out = new Float32Array(2 * x.length);
  for (let i = 0; i < x.length; i++) {
    out[2 * i] = x[i];
    let sum = 0;
    for (let k = 1; k <= FILTER; k += 2) sum += half[k] * ((x[i + (k + 1) / 2] ?? 0) + (x[i - (k - 1) / 2] ?? 0));
    out[2 * i + 1] = 2 * sum;
  }
  return out;
}
/** 44100 to 22050 Hz. */
export function halved(x) {
  const out = new Float32Array(x.length >> 1);
  for (let i = 0; i < out.length; i++) {
    let sum = half[0] * x[2 * i];
    for (let k = 1; k <= FILTER; k += 2) sum += half[k] * ((x[2 * i + k] ?? 0) + (x[2 * i - k] ?? 0));
    out[i] = sum;
  }
  return out;
}

const SHARED = 34398; // samples that a segment has in common with the next: there one fades into the other

/** Where the segments of a recording begin. @param {number} length samples at 44100 Hz */
export function planSegments(length) {
  const out = [0];
  while (out.at(-1) + SEGMENT < length) out.push(out.at(-1) + SEGMENT - SHARED);
  return out;
}

/**
 * A whole recording.
 * @param {ReturnType<typeof createNetwork>} network
 * @param {Float32Array} pcm at 22050 Hz
 * @param {{wanted?:string[], heard?:Float32Array[][], onProgress?:(f:number)=>void, shouldStop?:()=>boolean, rest?:()=>Promise<void>}} [on]
 *   wanted: which PARTS; heard: the segments that were heard so far, for when an engine has to start again
 * @returns {Promise<Record<string, Float32Array>|null>} at 22050 Hz; null when stopped
 */
export async function takeAllApart(network, pcm, { wanted = ['rest'], heard = [], onProgress = () => {}, shouldStop = () => false, rest } = {}) {
  const sound = twice(pcm);
  const plan = planSegments(sound.length);
  while (heard.length < plan.length) {
    if (shouldStop()) return null;
    const part = new Float32Array(SEGMENT);
    part.set(sound.subarray(plan[heard.length], plan[heard.length] + SEGMENT));
    const all = part.some((v) => Math.abs(v) > 1e-4) ? await takeApart(network, part, rest) : PARTS.map(() => part);
    if (!all.every((x) => Number.isFinite(x[0]) && Number.isFinite(x[SEGMENT >> 1]))) throw new Error('This device gave no usable result');
    heard.push(all.filter((_, i) => wanted.includes(PARTS[i])));
    onProgress(heard.length / plan.length);
  }
  return Object.fromEntries(PARTS.filter((name) => wanted.includes(name)).map((name, i) => {
    const out = new Float32Array(sound.length);
    plan.forEach((from, k) => {
      const x = heard[k][i];
      for (let j = 0; j < SEGMENT && from + j < out.length; j++) {
        const rises = k ? Math.min(1, (j + 0.5) / SHARED) : 1;
        const falls = k < plan.length - 1 ? Math.min(1, (SEGMENT - j - 0.5) / SHARED) : 1;
        out[from + j] += x[j] * Math.min(rises, falls);
      }
    });
    return [name, halved(out)];
  }));
}
