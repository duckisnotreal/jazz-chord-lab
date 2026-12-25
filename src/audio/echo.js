// Long echoes worked out ahead of the sound: a room of two seconds, or all the strings of a grand piano that ring
// along. Pure numbers, no browser: the same sound on every device.

/**
 * The Fourier transform of n = 2^k complex numbers, in place. With re and im swapped it goes back (n times too large).
 * @param {number} n
 * @returns {(re:Float32Array, im:Float32Array)=>void}
 */
export function createFft(n) {
  const cos = new Float32Array(n / 2);
  const sin = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const swap = [];
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) swap.push(i, j);
  }
  const pairs = Uint32Array.from(swap);
  return (re, im) => {
    for (let p = 0; p < pairs.length; p += 2) {
      const i = pairs[p];
      const j = pairs[p + 1];
      const a = re[i];
      re[i] = re[j];
      re[j] = a;
      const b = im[i];
      im[i] = im[j];
      im[j] = b;
    }
    for (let half = 1, step = n / 2; half < n; half *= 2, step /= 2) {
      for (let from = 0; from < n; from += 2 * half) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const i = from + k;
          const j = i + half;
          const c = cos[w];
          const s = sin[w];
          const x = re[j] * c + im[j] * s;
          const y = im[j] * c - re[j] * s;
          re[j] = re[i] - x;
          im[j] = im[i] - y;
          re[i] += x;
          im[i] += y;
        }
      }
    }
  };
}

/** Do work that comes in small steps at once. @template T @param {Generator<void, T>} steps @returns {T} */
export function atOnce(steps) {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return /** @type {T} */ (value);
  }
}

/**
 * What an answer (left and right) looks like to the echoes below: cut into blocks, each as its spectrum.
 * Both sides travel through one transform, as the real and the imaginary part of its numbers. In small steps.
 * @param {[Float32Array, Float32Array]} sides
 * @param {number} block samples, a power of two
 */
export function* answerInSteps([left, right], block) {
  const n = 2 * block;
  const fft = createFft(n);
  const parts = [];
  for (let from = 0; from < left.length; from += block) {
    const re = new Float32Array(n);
    const im = new Float32Array(n);
    re.set(left.subarray(from, from + block));
    im.set(right.subarray(from, from + block));
    fft(re, im);
    // both = (L + R) / 2 and apart = (L - R) / 2 of the two spectra
    const part = { bothRe: new Float32Array(n), bothIm: new Float32Array(n), apartRe: new Float32Array(n), apartIm: new Float32Array(n) };
    for (let k = 0; k < n; k++) {
      const m = (n - k) % n;
      const lRe = (re[k] + re[m]) / 2;
      const lIm = (im[k] - im[m]) / 2;
      const rRe = (im[k] + im[m]) / 2;
      const rIm = (re[m] - re[k]) / 2;
      part.bothRe[k] = (lRe + rRe) / 2 / n;
      part.bothIm[k] = (lIm + rIm) / 2 / n;
      part.apartRe[k] = (lRe - rRe) / 2 / n;
      part.apartIm[k] = (lIm - rIm) / 2 / n;
    }
    parts.push(part);
    yield;
  }
  return { block, fft, parts };
}
/** The same at once. @param {[Float32Array, Float32Array]} sides @param {number} block */
export const prepareAnswer = (sides, block) => atOnce(answerInSteps(sides, block));

/**
 * An echo that goes through a song block by block. It costs nothing while nothing sounds in it.
 * @param {ReturnType<typeof prepareAnswer>} answer
 */
export function createEcho({ block, fft, parts }) {
  const n = 2 * block;
  const before = [new Float32Array(block), new Float32Array(block)]; // the block before this one
  /** @type {({re:Float32Array, im:Float32Array}|null)[]} the spectra of what went in, the newest first */
  const went = [];
  const spare = []; // spectra to be used again
  const done = (spectrum) => spectrum && spare.push(spectrum);
  const outRe = new Float32Array(n);
  const outIm = new Float32Array(n);
  const silent = (x) => {
    for (let i = 0; i < x.length; i += 1) if (x[i] !== 0) return false;
    return true;
  };
  return {
    /** Forget what went in. */
    clear() {
      went.splice(0).forEach(done);
      for (const side of before) side.fill(0);
    },
    /** Whether something still sounds in here. */
    get rings() {
      return went.some(Boolean);
    },
    /**
     * @param {Float32Array} left one block of sound that goes in
     * @param {Float32Array} right
     * @param {(left:Float32Array, right:Float32Array)=>void} give gets the block that comes out; it is used again later
     */
    through(left, right, give) {
      let now = null;
      if (went.length >= parts.length) done(went.pop());
      if (![left, right, ...before].every(silent)) {
        now = spare.pop() || { re: new Float32Array(n), im: new Float32Array(n) };
        now.re.set(before[0]);
        now.re.set(left, block);
        now.im.set(before[1]);
        now.im.set(right, block);
        fft(now.re, now.im);
      }
      went.unshift(now);
      before[0].set(left);
      before[1].set(right);
      if (!went.some(Boolean)) return;
      outRe.fill(0);
      outIm.fill(0);
      went.forEach((x, p) => {
        if (!x) return;
        const { bothRe, bothIm, apartRe, apartIm } = parts[p];
        const { re, im } = x;
        for (let k = 0; k < n; k++) {
          const m = k ? n - k : 0;
          const a = re[k];
          const b = im[k];
          const c = re[m];
          const d = -im[m];
          outRe[k] += a * bothRe[k] - b * bothIm[k] + c * apartRe[k] - d * apartIm[k];
          outIm[k] += a * bothIm[k] + b * bothRe[k] + c * apartIm[k] + d * apartRe[k];
        }
      });
      fft(outIm, outRe); // back
      give(outRe.subarray(block), outIm.subarray(block));
    },
  };
}
