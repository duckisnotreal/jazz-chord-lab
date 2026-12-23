// Chromagram from PCM: 12 pitch-class energies per frame, for comparing an
// arrangement with the recording.

const N = 4096; // FFT size
const LOG2N = 12;
const F_LOW = 55;
const F_HIGH = 2000;

// Preallocated radix-2 FFT state, shared by all calls.
const re = new Float64Array(N);
const im = new Float64Array(N);
const hann = new Float64Array(N);
const cosT = new Float64Array(N / 2);
const sinT = new Float64Array(N / 2);
const bitrev = new Uint32Array(N);
for (let i = 0; i < N; i++) {
  hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  let r = 0;
  for (let b = 0; b < LOG2N; b++) r |= ((i >> b) & 1) << (LOG2N - 1 - b);
  bitrev[i] = r;
}
for (let k = 0; k < N / 2; k++) {
  cosT[k] = Math.cos((2 * Math.PI * k) / N);
  sinT[k] = -Math.sin((2 * Math.PI * k) / N);
}

/** In-place iterative radix-2 FFT of re/im. */
function fft() {
  for (let i = 0; i < N; i++) {
    const j = bitrev[i];
    if (j > i) {
      let t = re[i]; re[i] = re[j]; re[j] = t;
      t = im[i]; im[i] = im[j]; im[j] = t;
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1;
    const step = N / size;
    for (let start = 0; start < N; start += size) {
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

/** Spectrum (re, im) of N windowed samples from `off`. */
function transform(pcm, off) {
  for (let i = 0; i < N; i++) {
    const j = off + i;
    re[i] = j >= 0 && j < pcm.length ? pcm[j] * hann[i] : 0;
    im[i] = 0;
  }
  fft();
}

const TUNE_FRAMES = 160; // spread over the recording
const TUNE_LOW = 300; // Hz, below this the bins are too wide to tell
const TUNE_HIGH = 2200;
const TUNE_SURE = 0.2; // 0 = pitches spread evenly between the keys, 1 = all equally far off
const TUNE_SAME = 5; // cents, near enough to leave as it is

/**
 * How a recording is tuned against A = 440 Hz: 1 = the same, 1.02 = about a
 * third of a semitone sharp. Every spectral peak votes for how far it is from
 * the nearest key. 1 when that is unclear (silence, drums, speech).
 * @param {Float32Array} pcm
 * @param {number} sr
 * @returns {number}
 */
export function estimateTuning(pcm, sr) {
  const lo = Math.ceil((TUNE_LOW * N) / sr);
  const hi = Math.min(N / 2 - 2, Math.floor((TUNE_HIGH * N) / sr));
  const step = Math.max(N / 2, Math.floor((pcm.length - N) / TUNE_FRAMES));
  const mag = new Float64Array(N / 2);
  let x = 0;
  let y = 0;
  let sum = 0;
  for (let off = 0; off + N <= pcm.length; off += step) {
    transform(pcm, off);
    let top = 0;
    for (let k = lo - 1; k <= hi + 1; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      top = Math.max(top, mag[k]);
    }
    if (top < 1e-3) continue;
    for (let k = lo; k <= hi; k++) {
      if (mag[k] < 0.05 * top || mag[k] <= mag[k - 1] || mag[k] < mag[k + 1]) continue;
      const [a, b, c] = [Math.log(mag[k - 1] + 1e-9), Math.log(mag[k]), Math.log(mag[k + 1] + 1e-9)];
      const at = k + (0.5 * (a - c)) / (a - 2 * b + c || 1);
      const turn = 2 * Math.PI * 12 * Math.log2((at * sr) / N / 440); // one turn = one semitone
      x += mag[k] * Math.cos(turn);
      y += mag[k] * Math.sin(turn);
      sum += mag[k];
    }
  }
  if (!sum || Math.hypot(x, y) < TUNE_SURE * sum) return 1;
  const cents = (100 * Math.atan2(y, x)) / (2 * Math.PI);
  return Math.abs(cents) < TUNE_SAME ? 1 : 2 ** (cents / 1200);
}

const binMaps = new Map();
/** FFT bins in 55-2000 Hz and the pitch class of each, for a sample rate and tuning. */
function binMap(sr, tune) {
  const id = `${sr} ${tune}`;
  if (!binMaps.has(id)) {
    const lo = Math.ceil((F_LOW * N) / sr);
    const hi = Math.min(N / 2 - 1, Math.floor((F_HIGH * N) / sr));
    const pcs = new Int8Array(Math.max(0, hi - lo + 1));
    for (let k = lo; k <= hi; k++) {
      const midi = Math.round(69 + 12 * Math.log2((k * sr) / N / (440 * tune)));
      pcs[k - lo] = ((midi % 12) + 12) % 12;
    }
    binMaps.set(id, { lo, pcs });
  }
  return binMaps.get(id);
}

/**
 * Chromagram: Hann-windowed FFT of 4096, bins 55-2000 Hz folded into pitch
 * classes (magnitude), each frame L2-normalised (silent frames stay zero).
 * Frame i is centred on sample i * hop (time i * hop / sr), zero-padded at
 * the edges.
 * @param {Float32Array} pcm
 * @param {number} sr
 * @param {number} [hop]
 * @param {number} [tune] pitch of the recording against A = 440 Hz (estimateTuning)
 * @returns {number[][]} frames x 12
 */
export function chromagram(pcm, sr, hop = 2048, tune = 1) {
  const { lo, pcs } = binMap(sr, tune);
  const frames = [];
  const count = pcm.length ? Math.floor((pcm.length - 1) / hop) + 1 : 0;
  for (let f = 0; f < count; f++) {
    const off = f * hop - N / 2;
    transform(pcm, off);
    const c = new Array(12).fill(0);
    for (let k = 0; k < pcs.length; k++) {
      const b = lo + k;
      c[pcs[k]] += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
    }
    const norm = Math.hypot(...c);
    frames.push(norm > 1e-9 ? c.map((v) => v / norm) : c.fill(0));
  }
  return frames;
}
