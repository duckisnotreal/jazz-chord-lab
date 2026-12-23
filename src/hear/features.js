// What the piano model looks at: 229 loudness bands per frame, each measured
// through 6 windows (one wide, five narrow ones from early to late in the
// frame), which tells it exactly when a key goes down.

export const HEAR_SR = 22050;
export const HOP = 512;
const WIN = 2048;
const HALF = WIN / 2;
export const BANDS = 229;
export const WINDOWS = 6;
/** Seconds per frame. */
export const FRAME = HOP / HEAR_SR;
const EPS = 1e-5;

const cosT = Float64Array.from({ length: HALF }, (_, k) => Math.cos((2 * Math.PI * k) / WIN));
const sinT = Float64Array.from({ length: HALF }, (_, k) => -Math.sin((2 * Math.PI * k) / WIN));
const bitrev = new Uint32Array(WIN);
for (let i = 1; i < WIN; i++) bitrev[i] = (bitrev[i >> 1] >> 1) | (i & 1 ? HALF : 0);

/** In-place radix-2 FFT of WIN points. */
function fft(re, im) {
  for (let i = 0; i < WIN; i++) {
    const j = bitrev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let size = 2; size <= WIN; size <<= 1) {
    const half = size >> 1;
    const step = WIN / size;
    for (let start = 0; start < WIN; start += size) {
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * step];
        const wi = sinT[k * step];
        const a = start + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** Triangular bands from 30 Hz to 8 kHz on the mel scale, as [first bin, weights][]. */
function melBands() {
  const mel = (hz) => 2595 * Math.log10(1 + hz / 700);
  const hz = (m) => 700 * (10 ** (m / 2595) - 1);
  const lo = mel(30);
  const hi = mel(8000);
  const f = Array.from({ length: BANDS + 2 }, (_, i) => hz(lo + ((hi - lo) * i) / (BANDS + 1)));
  return Array.from({ length: BANDS }, (_, i) => {
    const w = [];
    let first = 0;
    for (let k = 0; k <= HALF; k++) {
      const at = (k * HEAR_SR) / WIN;
      const v = Math.min((at - f[i]) / (f[i + 1] - f[i]), (f[i + 2] - at) / (f[i + 2] - f[i + 1]));
      if (v <= 0) continue;
      if (!w.length) first = k;
      w.push(v);
    }
    return [first, Float64Array.from(w)];
  });
}

/**
 * @param {ArrayLike<number>} sigma width of each narrow window, as learned
 * @param {ArrayLike<number>} center where each sits, as learned
 */
export function createFeatures(sigma, center) {
  const wins = [Float64Array.from({ length: WIN }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN))];
  for (let j = 0; j < sigma.length; j++) {
    const s = (sigmoid(sigma[j]) * WIN) / 2;
    const c = sigmoid(center[j]) * WIN;
    wins.push(Float64Array.from({ length: WIN }, (_, i) => Math.exp(-0.5 * ((i - c) / s) ** 2)));
  }
  const bands = melBands();
  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  const pa = new Float64Array(HALF + 1);
  const pb = new Float64Array(HALF + 1);
  const logEps = Math.log(EPS);
  /**
   * @param {Float32Array} pcm mono at HEAR_SR
   * @param {number} frames frame i is centred on sample i * HOP; silence around the recording
   * @returns {Float32Array} frames x BANDS x WINDOWS
   */
  return (pcm, frames) => {
    const n = pcm.length;
    // Every recording is brought to the same loudness, counted over the frames.
    let sum = 0;
    let square = 0;
    for (let t = 0; t < frames; t++) {
      const off = t * HOP - HALF;
      for (let i = Math.max(0, -off), end = Math.min(WIN, n - off); i < end; i++) {
        const v = pcm[off + i];
        sum += v;
        square += v * v;
      }
    }
    const count = frames * WIN;
    const mean = sum / count;
    const gain = 1 / (Math.sqrt(Math.max(0, square / count - mean * mean)) + 1e-8);
    const out = new Float32Array(frames * BANDS * WINDOWS);
    for (let t = 0; t < frames; t++) {
      const off = t * HOP - HALF;
      for (let w = 0; w < WINDOWS; w += 2) {
        const [wa, wb] = [wins[w], wins[w + 1]];
        for (let i = 0; i < WIN; i++) {
          const j = off + i;
          const v = ((j >= 0 && j < n ? pcm[j] : 0) - mean) * gain;
          re[i] = v * wa[i];
          im[i] = v * wb[i];
        }
        fft(re, im);
        // Two real signals in one transform: take them apart again.
        for (let k = 0; k <= HALF; k++) {
          const m = (WIN - k) % WIN;
          const ar = re[k] + re[m];
          const ai = im[k] - im[m];
          const br = im[k] + im[m];
          const bi = re[m] - re[k];
          pa[k] = ar * ar + ai * ai;
          pb[k] = br * br + bi * bi;
        }
        for (let b = 0; b < BANDS; b++) {
          const [first, weight] = bands[b];
          let sa = 0;
          let sb = 0;
          for (let k = 0; k < weight.length; k++) {
            sa += weight[k] * pa[first + k];
            sb += weight[k] * pb[first + k];
          }
          // 2 / (4 WIN): the spectrum's scale at the 44.1 kHz the model was trained on
          const at = (t * BANDS + b) * WINDOWS + w;
          out[at] = 1 - Math.log(sa / (2 * WIN) + EPS) / logEps;
          out[at + 1] = 1 - Math.log(sb / (2 * WIN) + EPS) / logEps;
        }
      }
    }
    return out;
  };
}
