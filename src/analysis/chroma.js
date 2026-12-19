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

const binMaps = new Map();
/** FFT bins in 55-2000 Hz and the pitch class of each, for a sample rate. */
function binMap(sr) {
  if (!binMaps.has(sr)) {
    const lo = Math.ceil((F_LOW * N) / sr);
    const hi = Math.min(N / 2 - 1, Math.floor((F_HIGH * N) / sr));
    const pcs = new Int8Array(Math.max(0, hi - lo + 1));
    for (let k = lo; k <= hi; k++) {
      const midi = Math.round(69 + 12 * Math.log2((k * sr) / N / 440));
      pcs[k - lo] = ((midi % 12) + 12) % 12;
    }
    binMaps.set(sr, { lo, pcs });
  }
  return binMaps.get(sr);
}

/**
 * Chromagram: Hann-windowed FFT of 4096, bins 55-2000 Hz folded into pitch
 * classes (magnitude), each frame L2-normalised (silent frames stay zero).
 * Frame i is centred on sample i * hop (time i * hop / sr), zero-padded at
 * the edges.
 * @param {Float32Array} pcm
 * @param {number} sr
 * @param {number} [hop]
 * @returns {number[][]} frames x 12
 */
export function chromagram(pcm, sr, hop = 2048) {
  const { lo, pcs } = binMap(sr);
  const frames = [];
  const count = pcm.length ? Math.floor((pcm.length - 1) / hop) + 1 : 0;
  for (let f = 0; f < count; f++) {
    const off = f * hop - N / 2;
    for (let i = 0; i < N; i++) {
      const j = off + i;
      re[i] = j >= 0 && j < pcm.length ? pcm[j] * hann[i] : 0;
      im[i] = 0;
    }
    fft();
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
