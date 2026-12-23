// Captured audio kept small: downsampled as it arrives into one growing buffer.

const ZEROS = 16; // sinc zero crossings each side of the low-pass filter

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/**
 * Streaming resampler (windowed-sinc low-pass, one filter per phase). Feed it
 * chunks in order; the output does not depend on where they are cut. Its
 * output runs a few milliseconds behind until flush().
 * @param {number} from input rate (Hz, integer)
 * @param {number} to output rate (Hz, integer)
 * @returns {{push:(chunk:Float32Array)=>Float32Array, flush:()=>Float32Array}}
 */
export function createResampler(from, to) {
  if (from === to) return { push: (c) => c, flush: () => new Float32Array(0) };
  const g = gcd(from, to);
  const up = to / g; // output sample k sits at input position k * down / up
  const down = from / g;
  const cutoff = Math.min(1, to / from) * 0.95; // share of the input's Nyquist
  const half = Math.ceil(ZEROS / cutoff);
  const taps = 2 * half;
  const filters = Array.from({ length: up }, (_, phase) => {
    const h = new Float32Array(taps);
    let sum = 0;
    for (let i = 0; i < taps; i++) {
      const x = i - half + 1 - phase / up;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x);
      h[i] = Math.abs(x) < half ? sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / half)) : 0;
      sum += h[i];
    }
    return h.map((v) => v / sum);
  });

  let hist = new Float32Array(half - 1); // input still needed; silence before the start
  let base = -(half - 1); // input index of hist[0]
  let received = 0;
  let k = 0; // next output sample

  const run = (chunk, limit) => {
    const buf = new Float32Array(hist.length + chunk.length);
    buf.set(hist);
    buf.set(chunk, hist.length);
    const end = base + buf.length;
    const out = new Float32Array(Math.ceil((chunk.length * up) / down) + 2);
    let n = 0;
    for (; ; k++) {
      const pos = Math.floor((k * down) / up);
      if (pos + half >= end || (k * down) / up >= limit) break;
      const h = filters[(k * down) % up];
      const s = pos - half + 1 - base;
      let v = 0;
      for (let i = 0; i < taps; i++) v += h[i] * buf[s + i];
      out[n++] = v;
    }
    const keep = Math.floor((k * down) / up) - half + 1; // first input the next output needs
    hist = buf.slice(keep - base);
    base = keep;
    return out.subarray(0, n);
  };

  return {
    push(chunk) {
      received += chunk.length;
      return run(chunk, Infinity);
    },
    flush: () => run(new Float32Array(half + 1), received),
  };
}

/** One Float32Array that doubles when full. */
export function createPcmBuffer(initial = 1 << 16) {
  let data = new Float32Array(initial);
  let length = 0;
  return {
    get length() {
      return length;
    },
    get capacity() {
      return data.length;
    },
    append(chunk) {
      const need = length + chunk.length;
      if (need > data.length) {
        let cap = Math.max(1, data.length);
        while (cap < need) cap *= 2;
        const grown = new Float32Array(cap);
        grown.set(data.subarray(0, length));
        data = grown;
      }
      data.set(chunk, length);
      length = need;
    },
    /** The last n samples (a view, not a copy). */
    tail: (n) => data.subarray(Math.max(0, length - n), length),
    /**
     * Everything, and the buffer starts again empty. The spare capacity is
     * given back without a second copy where ArrayBuffer.transfer exists;
     * elsewhere this is a view of the whole buffer.
     */
    take() {
      const out =
        typeof data.buffer.transfer === 'function'
          ? new Float32Array(data.buffer.transfer(length * 4))
          : data.subarray(0, length);
      data = new Float32Array(initial);
      length = 0;
      return out;
    },
  };
}
