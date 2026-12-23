// From the model's scores to notes: on each key, the set of notes that do not
// overlap and score best together (Viterbi), then how hard and exactly when
// each was played.
import { FRAME } from './features.js';
import { KEYS, LOW_KEY } from './network.js';

const SIZE = 256;

/**
 * The best notes of one key.
 * @param {Float32Array} s scores of all keys, [key][last frame][first frame]
 * @param {number} key
 * @param {number} n frames
 * @param {number} from the first frame that is still free
 * @returns {[number, number][]} first and last frame of each note
 */
export function bestNotes(s, key, n, from = 0) {
  const at = key * n * n;
  const best = new Float64Array(n);
  const jump = new Int32Array(n); // 0 = nothing starts here, else frames to the note's end
  const single = (b) => Math.max(0, s[at + b * n + b]);
  best[n - 1] = single(n - 1);
  for (let b = n - 2; b >= from; b--) {
    let top = best[b + 1];
    let to = 0;
    for (let e = b + 1, i = at + e * n + b; e < n; e++, i += n) {
      const v = s[i];
      if (v > 0 && best[e] + v > top) {
        top = best[e] + v;
        to = e - b;
      }
    }
    best[b] = top + single(b);
    jump[b] = to;
  }
  const out = [];
  let b = from;
  while (b < n - 1) {
    if (s[at + b * n + b] > 0) out.push([b, b]);
    if (jump[b]) out.push([b, b + jump[b]]);
    b += jump[b] || 1;
  }
  if (s[at + n * n - 1] > 0) out.push([n - 1, n - 1]);
  return out;
}

const gelu = (x) => 0.5 * x * (1 + erf(x * Math.SQRT1_2));
/** Abramowitz and Stegun 7.1.26. */
function erf(x) {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}
/** Mean of the continuous Bernoulli distribution with this logit. */
function middle(logit) {
  const p = 1 / (1 + Math.exp(-logit));
  if (Math.abs(p - 0.5) < 1e-3) return 0.5;
  if (p < 1e-6 || p > 1 - 1e-6) return p < 0.5 ? 0 : 1;
  return p / (2 * p - 1) + 1 / (Math.log1p(-p) - Math.log(p));
}

/** Two dense layers in plain JavaScript (weights: inputs x outputs). */
function smallNet(w, name) {
  const [a, ab, b, bb] = ['0.weight', '0.bias', '3.weight', '3.bias'].map((k) => w[`${name}.${k}`].data);
  const mid = ab.length;
  const outs = bb.length;
  return (x) => {
    const h = Float64Array.from(ab);
    for (let i = 0; i < x.length; i++) for (let j = 0, r = i * mid, v = x[i]; j < mid; j++) h[j] += v * a[r + j];
    const y = Float64Array.from(bb);
    for (let j = 0; j < mid; j++) {
      const v = gelu(h[j]);
      for (let k = 0, r = j * outs; k < outs; k++) y[k] += v * b[r + k];
    }
    return y;
  };
}

/** @param {Record<string, {data:Float32Array}>} w weights by name */
export function createTouch(w) {
  const force = smallNet(w, 'velocityPredictor');
  const edges = smallNet(w, 'refinedOFPredictor');
  /**
   * How a note was played, from the model's rows at its first and last frame.
   * @returns {{amp:number, start:number, end:number, begins:boolean, ends:boolean}}
   *   start, end: frames to add; begins, ends: not cut off by the edge of the piece
   */
  return (first, last) => {
    const x = new Float32Array(3 * SIZE);
    for (let i = 0; i < SIZE; i++) {
      x[i] = first[i];
      x[SIZE + i] = last[i];
      x[2 * SIZE + i] = first[i] * last[i];
    }
    const v = force(x);
    let hard = 0;
    for (let i = 1; i < v.length; i++) if (v[i] > v[hard]) hard = i;
    const e = edges(x);
    const shift = (l) => Math.min(0.5, Math.max(-0.5, (middle(l) - 0.5) / 0.99));
    return { amp: hard / 127, start: shift(e[0]), end: shift(e[1]), begins: e[2] > 0, ends: e[3] > 0 };
  };
}

/**
 * Joins the notes of overlapping pieces of a recording.
 * A piece gives `add` its notes in frames; a note cut off by the end of one
 * piece is completed by the next.
 */
export function createTimeline() {
  const keys = Array.from({ length: KEYS }, () => []);
  return {
    add(key, note) {
      const list = keys[key];
      const prev = list.at(-1);
      if (prev && note.start < prev.end) {
        if (note.begins) list[list.length - 1] = note;
        else {
          prev.ends = note.ends;
          prev.end = Math.max(prev.end, note.end);
        }
      } else if (note.begins) list.push(note);
    },
    /** @returns {import('../music/theory.js').Note[]} in time order, in seconds */
    notes() {
      const out = [];
      keys.forEach((list, key) => list.forEach((x, i) => {
        if (x.ends || i === list.length - 1) out.push({ start: Math.max(0, x.start) * FRAME, end: x.end * FRAME, midi: LOW_KEY + key, amp: x.amp });
      }));
      return out.filter((x) => x.end > x.start).sort((a, b) => a.start - b.start || a.midi - b.midi);
    },
  };
}
