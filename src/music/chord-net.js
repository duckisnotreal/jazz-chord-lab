// Reads the chords of a whole piece: a small neural network looks at what is
// struck and held in every half beat, with about four bars around it, and says
// how likely each chord is there; then the best line of chords through the
// piece is chosen. The network sees the music from each of the 12 possible
// roots in turn, so it knows every key equally well.
// It was trained on generated jazz piano over real chord charts, and on the
// piano performances of POP909, whose chords are known.
import { pc } from './theory.js';

/** @typedef {import('./theory.js').Note} Note */

const REGISTERS = [45, 55, 67]; // splits: deep bass, tenor, middle, top
const PLANES = 12; // pictures of 12 pitch classes per step
export const INPUTS = PLANES * 12;
const EARLY = 0.25; // of a step: a note this much before the step belongs to it
const BASS_TOP = 55;

const register = (m) => REGISTERS.filter((r) => m >= r).length;

/** Half-beat steps on the beats: times of their starts, with the end last. */
export function stepTimes(beats, end) {
  const out = [];
  beats.forEach((b, i) => {
    const next = beats[i + 1] ?? Math.max(end, b + (b - (beats[i - 1] ?? b - 0.5)));
    out.push(b, (b + next) / 2);
  });
  out.push(beats.length > 1 ? 2 * beats.at(-1) - beats.at(-2) : end);
  return out;
}

/**
 * @param {Note[]} notes
 * @param {number[]} times from stepTimes
 * @returns {Uint8Array} steps x PLANES x 12, 0..255
 */
export function chordPicture(notes, times) {
  const n = times.length - 1;
  const out = new Uint8Array(n * INPUTS);
  if (n < 1 || !notes.length) return out;
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  const amps = sorted.map((x) => x.amp).sort((a, b) => a - b);
  const loud = amps[Math.floor(amps.length * 0.8)] || 1;
  const put = (t, plane, p, v) => {
    const i = (t * PLANES + plane) * 12 + p;
    out[i] = Math.min(255, out[i] + Math.round(255 * Math.min(1, v)));
  };
  const struck = Array.from({ length: n }, () => []);
  let k = 0;
  for (const x of sorted) {
    const at = (i) => times[i] - EARLY * (times[Math.min(n, i + 1)] - times[i]);
    while (k + 1 < n && at(k + 1) <= x.start) k++;
    const force = Math.min(1, 0.35 + (0.65 * x.amp) / loud);
    const r = register(x.midi);
    const p = pc(x.midi);
    struck[k].push(x);
    put(k, r, p, force);
    for (let t = k; t < n && times[t] < x.end; t++) {
      const from = Math.max(x.start, times[t]);
      const share = (Math.min(x.end, times[t + 1]) - from) / (times[t + 1] - times[t]);
      if (share > 0.05) put(t, 4 + r, p, share);
    }
  }
  // The lowest and the highest note struck, and the bass that still counts.
  let bass = null;
  let age = 0;
  struck.forEach((list, t) => {
    age++;
    if (list.length) {
      const low = list.reduce((a, b) => (b.midi < a.midi ? b : a));
      const high = list.reduce((a, b) => (b.midi > a.midi ? b : a));
      if (low.midi < BASS_TOP) {
        put(t, 8, pc(low.midi), 1);
        bass = pc(low.midi);
        age = 0;
      }
      if (high !== low) put(t, 10, pc(high.midi), 1);
      const below = list.filter((x) => x.midi < high.midi - 2 && x.midi >= 45).length;
      if (below >= 2) put(t, 11, pc(high.midi), 1); // on top of a chord
    }
    if (bass !== null) put(t, 9, bass, Math.max(0.2, 1 - age / 16));
  });
  return out;
}

const DILATIONS = [1, 2, 4, 8, 16];

/** @param {{types:string[], width:number, tensors:Record<string, Float32Array>}} model */
export function createChordNet({ types, width: H, tensors: W }) {
  const K = types.length;
  /** y += x * m + b for rows of numbers (m: inputs x outputs). Nearly all the time goes here: four inputs at a time are faster. */
  const dense = (x, inputs, m, b, outputs, rows) => {
    const y = new Float32Array(rows * outputs);
    const at = new Int32Array(inputs); // where the weights are of the inputs that are not 0
    for (let r = 0; r < rows; r++) {
      const o = r * outputs;
      const from = r * inputs;
      let n = 0;
      for (let i = 0; i < inputs; i++) if (x[from + i] !== 0) at[n++] = i;
      for (let j = 0; j < outputs; j++) y[o + j] = b[j];
      let k = 0;
      for (; k + 3 < n; k += 4) {
        const v1 = x[from + at[k]], v2 = x[from + at[k + 1]], v3 = x[from + at[k + 2]], v4 = x[from + at[k + 3]];
        const w1 = at[k] * outputs, w2 = at[k + 1] * outputs, w3 = at[k + 2] * outputs, w4 = at[k + 3] * outputs;
        for (let j = 0; j < outputs; j++) y[o + j] += v1 * m[w1 + j] + v2 * m[w2 + j] + v3 * m[w3 + j] + v4 * m[w4 + j];
      }
      for (; k < n; k++) {
        const v = x[from + at[k]];
        for (let j = 0, w = at[k] * outputs; j < outputs; j++) y[o + j] += v * m[w + j];
      }
    }
    return y;
  };
  const relu = (x) => {
    for (let i = 0; i < x.length; i++) if (x[i] < 0) x[i] = 0;
    return x;
  };
  return {
    types,
    /**
     * @param {Uint8Array} picture from chordPicture
     * @returns {{chords:Float32Array, change:Float32Array}} chords: log chance of
     *   [step][root][type]; change: chance that a new chord starts at the step
     */
    read(picture) {
      const n = picture.length / INPUTS;
      // rows: root 0 of all steps, then root 1, ...
      const x = new Float32Array(12 * n * INPUTS);
      for (let r = 0; r < 12; r++) for (let t = 0; t < n; t++) for (let c = 0; c < PLANES; c++) for (let p = 0; p < 12; p++) x[((r * n + t) * PLANES + c) * 12 + p] = picture[(t * PLANES + c) * 12 + ((p + r) % 12)] / 255;
      const rows = 12 * n;
      let h = relu(dense(x, INPUTS, W.in, W.inb, H, rows));
      const mean = (a) => {
        const m = new Float32Array(n * H);
        for (let r = 0; r < 12; r++) for (let i = 0; i < n * H; i++) m[i] += a[r * n * H + i] / 12;
        return m;
      };
      DILATIONS.forEach((d, k) => {
        const wide = new Float32Array(rows * 3 * H); // the step before, this one and the one after
        for (let r = 0; r < 12; r++) for (let t = 0; t < n; t++) for (let s = -1; s <= 1; s++) {
          const u = t + s * d;
          if (u >= 0 && u < n) wide.set(h.subarray((r * n + u) * H, (r * n + u + 1) * H), ((r * n + t) * 3 + s + 1) * H);
        }
        const y = relu(dense(wide, 3 * H, W[`c${k}`], W[`c${k}b`], H, rows));
        const own = dense(y, H, W[`o${k}`], W[`o${k}b`], H, rows);
        const all = dense(mean(y), H, W[`a${k}`], W[`a${k}b`], H, n);
        const next = new Float32Array(rows * H);
        for (let r = 0; r < 12; r++) for (let i = 0; i < n * H; i++) next[r * n * H + i] = h[r * n * H + i] + own[r * n * H + i] + all[i];
        h = next;
      });
      const last = relu(Float32Array.from(h));
      const score = dense(last, H, W.out, W.outb, K, rows);
      const change = dense(mean(last), H, W.change, W.changeb, 1, n).map((v) => 1 / (1 + Math.exp(-v)));
      const chords = new Float32Array(n * 12 * K);
      for (let t = 0; t < n; t++) {
        let top = -Infinity;
        for (let r = 0; r < 12; r++) for (let q = 0; q < K; q++) top = Math.max(top, score[(r * n + t) * K + q]);
        let sum = 0;
        for (let r = 0; r < 12; r++) for (let q = 0; q < K; q++) sum += Math.exp(score[(r * n + t) * K + q] - top);
        const norm = top + Math.log(sum);
        for (let r = 0; r < 12; r++) for (let q = 0; q < K; q++) chords[(t * 12 + r) * K + q] = score[(r * n + t) * K + q] - norm;
      }
      return { chords, change };
    },
  };
}

export const LINE = { change: 1, cost: 1.2, floor: -9 };

/**
 * The best line of chords through the piece.
 * @param {{chords:Float32Array, change:Float32Array}} heard
 * @param {number} types
 * @param {typeof LINE} [opts]
 * @param {number[]} [eager] how much easier a chord may change at each step
 * @returns {{from:number, to:number, chord:number}[]} steps, chord = root * types + type
 */
export function bestLine({ chords, change }, types, opts = LINE, eager = []) {
  const n = change.length;
  const S = 12 * types;
  if (!n) return [];
  let score = Float64Array.from({ length: S }, (_, c) => Math.max(opts.floor, chords[c]));
  const back = new Int32Array(n * S).fill(-1);
  for (let t = 1; t < n; t++) {
    let top = 0;
    for (let c = 1; c < S; c++) if (score[c] > score[top]) top = c;
    const p = Math.min(0.999, Math.max(0.001, change[t]));
    const move = score[top] + opts.change * Math.log(p) - opts.cost + (eager[t] ?? 0);
    const stay = opts.change * Math.log(1 - p);
    const next = new Float64Array(S);
    for (let c = 0; c < S; c++) {
      const keep = score[c] + stay;
      back[t * S + c] = keep >= move ? c : top;
      next[c] = Math.max(keep, move) + Math.max(opts.floor, chords[t * S + c]);
    }
    score = next;
  }
  let c = score.indexOf(Math.max(...score));
  const out = [];
  let to = n;
  for (let t = n - 1; t >= 0; t--) {
    const b = t ? back[t * S + c] : -1;
    if (b !== c) {
      out.unshift({ from: t, to, chord: c });
      to = t;
      c = b;
    }
  }
  return out;
}
