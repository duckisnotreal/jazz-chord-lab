// The pocket ear: a piano model small enough for the processor of any phone,
// where the full model (hear.js) needs a graphics card. "Onsets and Frames"
// (Hawthorne et al., Google Magenta, Apache-2.0), made by scripts/pack-pocket-ear.mjs.
// It hears a key being struck and a key ringing separately, reading from left to right.

/** @typedef {import('../music/theory.js').Note} Note */
/**
 * @typedef {{frames:number, lead:number, struck:Float32Array, ringing:Float32Array, picture:Float32Array}} Heard
 *   lead: frames before the recording starts; per frame: the chance of each key to be struck and to ring, and the loudness of the bands
 */

export const POCKET_SR = 16000;
const HOP = 512;
export const FRAME = HOP / POCKET_SR; // s
export const MELS = 229;
const FFT = 2048;
const HALF = FFT / 2;
const BINS = HALF + 1;
const F_MIN = 30; // Hz
const RANGE = 80; // dB kept under the loudest band
export const LOW_MIDI = 21;
export const KEYS = 88;
const UNITS = 384;
const LOOK = 3; // frames either side that the model looks at
const PIECE = 480; // frames read at once, 15 s
const LEAD = 16; // frames of silence put before the recording: music that starts at once would be missed
// ---- the recording as the model wants it: 229 loudness bands, 31.25 times a second ----

const hann = Float64Array.from({ length: FFT }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT - 1))));
const cosT = Float64Array.from({ length: HALF }, (_, k) => Math.cos((2 * Math.PI * k) / FFT));
const sinT = Float64Array.from({ length: HALF }, (_, k) => -Math.sin((2 * Math.PI * k) / FFT));
const mirror = new Uint32Array(FFT);
for (let i = 1; i < FFT; i++) mirror[i] = (mirror[i >> 1] >> 1) | (i & 1 ? HALF : 0);

/** In-place radix-2 FFT. */
function fft(re, im) {
  for (let i = 0; i < FFT; i++) {
    const j = mirror[i];
    if (j <= i) continue;
    [re[i], re[j]] = [re[j], re[i]];
    [im[i], im[j]] = [im[j], im[i]];
  }
  for (let size = 2; size <= FFT; size <<= 1) {
    const half = size >> 1;
    const step = FFT / size;
    for (let start = 0; start < FFT; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * step];
        const wi = sinT[k * step];
        const a = start + k;
        const b = a + half;
        const r = re[b] * wr - im[b] * wi;
        const i = re[b] * wi + im[b] * wr;
        re[b] = re[a] - r;
        im[b] = im[a] - i;
        re[a] += r;
        im[a] += i;
      }
    }
  }
}

const melOf = (hz) => 1125 * Math.log(1 + hz / 700);
const MEL_LOW = melOf(F_MIN);
const MEL_STEP = (melOf(POCKET_SR / 2) - MEL_LOW) / (MELS + 1);
/** The band that holds a frequency. */
export const bandAt = (hz) => Math.max(0, Math.min(MELS - 1, Math.round((melOf(hz) - MEL_LOW) / MEL_STEP - 1)));

/** Triangular mel bands as [first bin, weights][]. */
function melBands() {
  const hz = (m) => 700 * (Math.exp(m / 1125) - 1);
  const f = Array.from({ length: MELS + 2 }, (_, i) => hz(MEL_LOW + MEL_STEP * i));
  const bin = (k) => ((POCKET_SR / 2) * k) / (BINS - 1);
  return Array.from({ length: MELS }, (_, i) => {
    const w = [];
    let first = 0;
    for (let k = 0; k < BINS; k++) {
      const v = Math.min((bin(k) - f[i]) / (f[i + 1] - f[i]), (f[i + 2] - bin(k)) / (f[i + 2] - f[i + 1]));
      if (v <= 0) continue;
      if (!w.length) first = k;
      w.push((v * 2) / (f[i + 2] - f[i]));
    }
    return /** @type {[number, Float64Array]} */ ([first, Float64Array.from(w)]);
  });
}
let bands;

const frameCount = (samples) => (samples > 0 ? Math.floor(samples / HOP) + 1 : 0);

/** Loudness of the bands in dB for frames from..to; frame i is centred on i * FRAME seconds. */
export function melFrames(pcm, from = 0, to = frameCount(pcm.length)) {
  bands ??= melBands();
  const out = new Float32Array(Math.max(0, to - from) * MELS);
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  const n = pcm.length;
  const at = (j) => pcm[j < 0 ? -j : j >= n ? 2 * n - 2 - j : j] ?? 0; // mirrored at the edges
  for (let t = from; t < to; t++) {
    for (let i = 0; i < FFT; i++) re[i] = at(t * HOP - HALF + i) * hann[i];
    im.fill(0);
    fft(re, im);
    const row = out.subarray((t - from) * MELS, (t - from + 1) * MELS);
    let top = -Infinity;
    bands.forEach(([first, w], b) => {
      let sum = 0;
      for (let k = 0; k < w.length; k++) sum += w[k] * (re[first + k] ** 2 + im[first + k] ** 2);
      row[b] = 10 * Math.log10(Math.max(1e-10, sum));
      top = Math.max(top, row[b]);
    });
    for (let b = 0; b < MELS; b++) row[b] = Math.max(row[b], top - RANGE);
  }
  return out;
}

/** The sound at POCKET_SR and at A = 440 Hz: with tune > 1 (a sharp piano) it comes out `tune` times longer. */
export function toPocketRate(pcm, sr, tune = 1) {
  const step = sr / (POCKET_SR * tune); // input samples per output sample
  const out = new Float32Array(Math.floor(pcm.length / step));
  const cut = Math.min(1, 1 / step) * 0.97; // stay below what POCKET_SR can hold
  const reach = Math.ceil(12 / cut);
  const PHASES = 256;
  const table = new Float32Array((PHASES + 1) * 2 * reach);
  for (let p = 0; p <= PHASES; p++) {
    for (let i = 0; i < 2 * reach; i++) {
      const x = i - reach + 1 - p / PHASES;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * cut * x) / (Math.PI * cut * x);
      table[p * 2 * reach + i] = Math.abs(x) < reach ? cut * sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / reach)) : 0;
    }
  }
  for (let i = 0; i < out.length; i++) {
    const t = i * step;
    const k = Math.floor(t);
    const row = Math.round((t - k) * PHASES) * 2 * reach;
    const first = k - reach + 1;
    let sum = 0;
    for (let j = Math.max(0, -first), end = Math.min(2 * reach, pcm.length - first); j < end; j++) sum += pcm[first + j] * table[row + j];
    out[i] = sum;
  }
  return out;
}

// ---- the network ----

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** The model's memory: one LSTM layer and its 88 outputs. It goes on where it stopped until fresh(). */
function createMemory(w, scope) {
  const { data: kernel, shape: [inputsAndUnits, W] } = w[`${scope}.memory.m`];
  const bias = w[`${scope}.memory.b`].data;
  const outKernel = w[`${scope}.out.m`].data;
  const outBias = w[`${scope}.out.b`].data;
  const inputs = inputsAndUnits - UNITS;
  const gates = new Float32Array(W);
  const live = new Uint16Array(inputsAndUnits);
  const value = new Float32Array(inputsAndUnits);
  const h = new Float32Array(UNITS);
  const c = new Float32Array(UNITS);
  return {
    fresh() {
      h.fill(0);
      c.fill(0);
    },
    /** @returns {Float32Array} frames x 88 chances */
    run(x, frames) {
      const out = new Float32Array(frames * KEYS);
      for (let t = 0; t < frames; t++) {
        // Many inputs are zero: only the others count.
        let n = 0;
        for (let i = 0; i < inputs; i++) {
          const v = x[t * inputs + i];
          if (v !== 0) { live[n] = i; value[n++] = v; }
        }
        for (let i = 0; i < UNITS; i++) { live[n] = inputs + i; value[n++] = h[i]; }
        gates.set(bias);
        let i = 0;
        for (; i + 3 < n; i += 4) {
          const [a, b, d, e] = [value[i], value[i + 1], value[i + 2], value[i + 3]];
          const [ka, kb, kd, ke] = [live[i] * W, live[i + 1] * W, live[i + 2] * W, live[i + 3] * W];
          for (let j = 0; j < W; j++) gates[j] += a * kernel[ka + j] + b * kernel[kb + j] + d * kernel[kd + j] + e * kernel[ke + j];
        }
        for (; i < n; i++) for (let j = 0, k = live[i] * W; j < W; j++) gates[j] += value[i] * kernel[k + j];
        for (let u = 0; u < UNITS; u++) {
          c[u] = c[u] * sigmoid(gates[2 * UNITS + u] + 1) + sigmoid(gates[u]) * Math.tanh(gates[UNITS + u]);
          h[u] = Math.tanh(c[u]) * sigmoid(gates[3 * UNITS + u]);
        }
        for (let p = 0; p < KEYS; p++) {
          let sum = outBias[p];
          for (let u = 0; u < UNITS; u++) sum += h[u] * outKernel[u * KEYS + p];
          out[t * KEYS + p] = sigmoid(sum);
        }
      }
      return out;
    },
  };
}

/** Three convolutions and one or two dense layers: a picture of the sound in, one row per frame out. */
function createEye(tf, w, scope) {
  const T = (name) => tf.tensor(w[name].data, w[name].shape);
  const layers = [0, 1, 2].map((i) => ({ filter: T(`${scope}.conv${i}.filter`), bias: T(`${scope}.conv${i}.bias`) }));
  const wide = { m: T(`${scope}.wide.m`), b: T(`${scope}.wide.b`) };
  const keys = w[`${scope}.keys.m`] && { m: T(`${scope}.keys.m`), b: T(`${scope}.keys.b`) };
  return (picture) => {
    let y = picture;
    layers.forEach(({ filter, bias }, i) => {
      y = tf.fused.conv2d({ x: y, filter, bias, strides: 1, pad: 'same', activation: 'relu' });
      if (i) y = y.maxPool([1, 2], [1, 2], 'valid');
    });
    const [, t, f, c] = y.shape;
    y = tf.fused.matMul({ a: y.reshape([t, f * c]), b: wide.m, bias: wide.b, activation: 'relu' });
    return keys ? tf.fused.matMul({ a: y, b: keys.m, bias: keys.b, activation: 'sigmoid' }) : y;
  };
}

/**
 * @param {any} tf TensorFlow.js
 * @param {Record<string, {data:Float32Array, shape:number[]}>} w
 */
export function createPocketEar(tf, w) {
  const eyes = [createEye(tf, w, 'onset'), createEye(tf, w, 'frame')];
  const onset = createMemory(w, 'onset');
  const frame = createMemory(w, 'frame');
  return {
    /**
     * What the model makes of a recording.
     * @param {Float32Array} sound mono at POCKET_SR, tuned to A = 440 Hz
     * @param {{onProgress?:(f:number)=>void, shouldStop?:()=>boolean|Promise<boolean>}} [opts]
     * @returns {Promise<Heard|null>} null when stopped
     */
    async listen(sound, { onProgress = () => {}, shouldStop = () => false } = {}) {
      const pcm = new Float32Array(sound.length + LEAD * HOP);
      pcm.set(sound, LEAD * HOP);
      const total = frameCount(pcm.length);
      const struck = new Float32Array(total * KEYS);
      const ringing = new Float32Array(total * KEYS);
      const picture = new Float32Array(total * MELS);
      onset.fresh();
      frame.fresh();
      for (let at = 0; at < total; at += PIECE) {
        if (await shouldStop()) return null;
        const n = Math.min(PIECE, total - at);
        const [from, to] = [Math.max(0, at - LOOK), Math.min(total, at + n + LOOK)];
        const part = melFrames(pcm, from, to);
        picture.set(part, from * MELS);
        const seen = tf.tidy(() => {
          const x = tf.tensor4d(part, [1, to - from, MELS, 1]);
          return eyes.map((eye) => eye(x).slice([at - from, 0], [n, -1]));
        });
        const [strikes, rings] = await Promise.all(seen.map((x) => x.data()));
        for (const x of seen) x.dispose();
        const hit = onset.run(strikes, n);
        const both = new Float32Array(n * 2 * KEYS);
        for (let t = 0; t < n; t++) {
          both.set(hit.subarray(t * KEYS, (t + 1) * KEYS), t * 2 * KEYS);
          both.set(rings.subarray(t * KEYS, (t + 1) * KEYS), (t * 2 + 1) * KEYS);
        }
        struck.set(hit, at * KEYS);
        ringing.set(frame.run(both, n), at * KEYS);
        onProgress(Math.min(1, (at + n) / total));
      }
      return { frames: total, lead: LEAD, struck, ringing, picture };
    },
  };
}
