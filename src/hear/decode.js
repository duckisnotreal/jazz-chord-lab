// From the model's scores to notes. The recording is heard in overlapping
// pieces, so most moments are heard twice: the scores of a possible note are
// averaged, then on each key the notes are chosen that do not overlap and
// score best together (Viterbi).
import { FRAME } from './features.js';
import { KEYS, LOW_KEY } from './network.js';

const SIZE = 256;
const KEEP = -6; // scores under this are as good as no note
const EDGE = 4; // frames: a note this close to the edge of a piece is judged by the other one
const BIAS = 0.75; // when in doubt, write the note: the model misses more than it makes up
const BIAS_PIECE = 1.5; // which notes get a closer look in each piece
const SAME = 2; // frames

/** @typedef {{b:Int32Array|number[], e:Int32Array|number[], s:Float32Array|number[]}} Scores first frame, last frame and score of possible notes */

/**
 * The best notes of one key.
 * @param {Scores} list sorted by first frame
 * @param {number} bias added to every score
 * @returns {[number, number][]} first and last frame of each note
 */
export function bestNotes({ b, e, s }, bias = 0) {
  const n = b.length;
  if (!n) return [];
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < n; i++) {
    if (b[i] < low) low = b[i];
    if (e[i] > high) high = e[i];
  }
  const best = new Float64Array(high - low + 2); // from this frame on
  const to = new Int32Array(high - low + 1).fill(-1);
  const alone = new Uint8Array(high - low + 1);
  let i = n - 1;
  for (let t = high; t >= low; t--) {
    let top = best[t - low + 1];
    let single = 0;
    for (; i >= 0 && b[i] === t; i--) {
      const v = s[i] + bias;
      if (v <= 0) continue;
      if (e[i] === t) single = v;
      else if (best[e[i] - low] + v > top) {
        top = best[e[i] - low] + v;
        to[t - low] = e[i];
      }
    }
    best[t - low] = top + single;
    if (single) alone[t - low] = 1;
  }
  const out = [];
  for (let t = low; t <= high; ) {
    if (alone[t - low]) out.push([t, t]);
    const next = to[t - low];
    if (next >= 0) out.push([t, next]);
    t = next >= 0 ? next : t + 1;
  }
  return out;
}

/**
 * The possible notes of some keys in one piece.
 * @param {Float32Array} scores [key][last frame][first frame]
 * @param {number} frames
 * @param {number} at frame of the recording where the piece starts
 * @returns {Scores[]}
 */
export function possibleNotes(scores, frames, at = 0) {
  return Array.from({ length: scores.length / (frames * frames) }, (_, key) => {
    const [b, e, s] = [[], [], []];
    const from = key * frames * frames;
    for (let i = 0; i < frames; i++) {
      for (let j = i, k = from + i * frames + i; j < frames; j++, k += frames) {
        if (scores[k] > KEEP) {
          b.push(i + at);
          e.push(j + at);
          s.push(scores[k]);
        }
      }
    }
    return { b, e, s };
  });
}

/** Notes that a single piece hears, for a closer look at how they were played. */
export const pieceNotes = (possible) => possible.map((list) => bestNotes(list, BIAS_PIECE));

/**
 * One key, heard in all pieces.
 * @param {{at:number, scores:Scores}[]} heard
 * @param {number} size frames from the first to the last of a piece
 * @param {number} end last frame of the recording
 * @returns {Scores} averaged over the pieces that could hear the whole note
 */
export function averageScores(heard, size, end) {
  const starts = (b, at) => b >= at + EDGE || (at <= 0 && b >= at);
  const ends = (e, at) => e < at + size - EDGE || (at + size >= end && e <= at + size);
  const sums = new Map(); // first frame -> last frame -> [sum, count]
  for (const { at, scores: { b, e, s } } of heard) {
    for (let i = 0; i < b.length; i++) {
      if (!starts(b[i], at) || !ends(e[i], at)) continue;
      let row = sums.get(b[i]);
      if (!row) sums.set(b[i], (row = new Map()));
      const got = row.get(e[i]);
      if (got) {
        got[0] += s[i];
        got[1]++;
      } else row.set(e[i], [s[i], 1]);
    }
  }
  const out = { b: [], e: [], s: [] };
  for (const first of [...sums.keys()].sort((x, y) => x - y)) {
    for (const [last, [sum, count]] of sums.get(first)) {
      const could = Math.max(count, heard.filter(({ at }) => starts(first, at) && ends(last, at)).length);
      out.b.push(first);
      out.e.push(last);
      out.s.push((sum + KEEP * (could - count)) / could);
    }
  }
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
   * @returns {{amp:number, start:number, end:number}} start, end: frames to add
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
    return { amp: hard / 127, start: shift(e[0]), end: shift(e[1]) };
  };
}

/** @typedef {{first:number, last:number, amp:number, start:number, end:number, inside:number}} Touch first, last: frames of the recording; inside: frames from the edge of its piece */

/** The note on a key from one frame to another, as it was played. */
function noteOf(key, [first, last], touches) {
  let touch = null;
  let best = -Infinity;
  for (const t of touches) {
    if (Math.abs(t.first - first) > SAME) continue;
    const worth = t.inside - 20 * Math.abs(t.first - first) - (Math.abs(t.last - last) > SAME ? 10 : 0);
    if (worth > best) [best, touch] = [worth, t];
  }
  const start = touch ? touch.first + touch.start : first;
  const stop = touch && Math.abs(touch.last - last) <= SAME ? touch.last + touch.end : last;
  return { start: Math.max(0, start * FRAME), end: Math.max(stop, start + 1) * FRAME, midi: LOW_KEY + key, amp: touch?.amp ?? 0.5 };
}
const inTime = (notes) => notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
const averaged = (pieces, key, size, end) => averageScores(pieces.map((p) => ({ at: p.at, scores: p.possible[key] })), size, end);

/** @typedef {{at:number, possible:Scores[], touches:Touch[][]}} Piece */

/**
 * The notes of the whole recording.
 * @param {Piece[]} pieces every piece counts, also one that heard nothing on a key
 * @param {number} size
 * @param {number} end last frame of the recording
 * @returns {import('../music/theory.js').Note[]} in time order, in seconds
 */
export function settle(pieces, size, end) {
  const out = [];
  for (let key = 0; key < KEYS; key++) {
    const touches = pieces.flatMap((p) => p.touches[key]);
    for (const found of bestNotes(averaged(pieces, key, size, end), BIAS)) out.push(noteOf(key, found, touches));
  }
  return inTime(out);
}

const CLEAN = 1.5; // how much more the second round counts: nobody sings there
const BIAS_TWICE = 0.8;
const FAR = 2 ** 20; // more frames than any recording has
const NOTHING = -9; // the score where a round has heard nothing at all
const AGREES = 0; // what the second round must say of a note by itself, or it may be a rest of the singing
const KNOWS = -2; // and the first one, where the voice may have covered it
const FAST = 10; // notes in a second: in faster passages the rounds miss too much for that
const AROUND = 2; // s
const DEEP = 48; // C3: below it hardly anybody sings, and the second round lacks notes that were taken for a bass
const OVERTONES = [12, 19, 24, 28, 31]; // semitones above a note
const DOUBTFUL = 1.5; // an overtone taken for a note is less sure than this
const SURER = 4; // and the note it belongs to is surer by so much
const TOGETHER = 0.04; // s
const THUMP = Math.round(0.2 / FRAME); // frames: a shorter deep sound that is gone with the singer was the singer
const EARLY = 2 ** 10; // the first piece begins so many frames before it, at most

/**
 * The notes of a recording with a singer, from two rounds of listening: to all of it, and to the piano alone. For each
 * possible note both say how sure they are. The voice may cover a note in the first round, and taking the voice out may
 * damage it in the second; singing is heard well in the first and hardly at all in the second.
 * `sure`: how sure both are of the note, for withoutOvertones and withoutTune.
 * @param {Piece[]} first
 * @param {Piece[]} again
 * @param {number} size
 * @param {number} end last frame of the recording
 * @param {boolean} [clean] nobody sings in the second round any more: then not every note of a fast passage must be heard in both
 * @returns {import('../music/theory.js').Note[]} in time order, in seconds
 */
export function settleTwice(first, again, size, end, clean = true) {
  const out = [];
  for (let key = 0; key < KEYS; key++) {
    const sums = new Map(); // first and last frame -> both scores
    [first, again].forEach((pieces, round) => {
      const { b, e, s } = averaged(pieces, key, size, end);
      for (let i = 0; i < b.length; i++) {
        const id = (b[i] + EARLY) * FAR + e[i] + EARLY;
        if (!sums.has(id)) sums.set(id, [KEEP, KEEP]);
        sums.get(id)[round] = s[i];
      }
    });
    const all = [...sums].sort(([a], [b]) => a - b);
    const scores = {
      b: all.map(([id]) => Math.floor(id / FAR) - EARLY),
      e: all.map(([id]) => (id % FAR) - EARLY),
      s: all.map(([, [one, two]]) => (one + CLEAN * two) / (1 + CLEAN)),
    };
    const touches = [...first, ...again].flatMap((p) => p.touches[key]);
    /** How sure a round is that a note begins here. */
    const sure = (round, frame) => all.reduce((best, [, both], i) => (Math.abs(scores.b[i] - frame) <= SAME ? Math.max(best, both[round]) : best), NOTHING);
    const mine = bestNotes(scores, BIAS_TWICE).map((found) => {
      const [one, two] = [sure(0, found[0]), sure(1, found[0])];
      return { found, both: one > KNOWS && two > AGREES, sure: (one + two) / 2 };
    }).filter((x) => clean || x.both);
    if (LOW_KEY + key < DEEP) {
      const known = mine.filter((x) => x.both).map((x) => x.found[0]);
      const left = averaged(again, key, size, end).b;
      const near = (frames, frame) => frames.some((f) => Math.abs(f - frame) <= SAME);
      mine.push(...bestNotes(averaged(first, key, size, end), BIAS)
        .filter(([from, to]) => !near(known, from) && (to - from >= THUMP || near(left, from)))
        .map((found) => ({ found, both: true, deep: true })));
    }
    for (const { found, both, deep, sure } of mine) out.push({ note: { ...noteOf(key, found, touches), sure }, both, deep });
  }
  return inTime(settled(out, clean));
}

/**
 * Without the overtones that were taken for notes: doubtful ones above a much surer note that sounds already.
 * @param {(import('../music/theory.js').Note & {sure?:number})[]} notes from settleTwice
 */
export function withoutOvertones(notes) {
  return notes.filter((x) => !(x.sure < DOUBTFUL && notes.some((low) => OVERTONES.includes(x.midi - low.midi)
    && low.sure > x.sure + SURER && low.start < x.start + TOGETHER && low.end > x.start + TOGETHER)));
}

/** Of what the rounds do not agree on, only what lies in a fast passage stays. */
function settled(all, clean) {
  const starts = all.map((x) => x.note.start).sort((a, b) => a - b);
  const many = (t) => starts.filter((s) => Math.abs(s - t) < AROUND).length / (2 * AROUND);
  const doubted = new Set(all.filter((x) => !x.both && !(clean && many(x.note.start) > FAST)));
  // The first round knows a deep note again that both together had already.
  const twice = (x) => x.deep && all.some((y) => !y.deep && !doubted.has(y) && y.note.midi === x.note.midi && Math.abs(y.note.start - x.note.start) <= SAME * FRAME);
  return all.filter((x) => !doubted.has(x) && !twice(x)).map((x) => x.note);
}

/** When the pedal is down, as one piece hears it. @param {Scores} possible @returns {[number, number][]} first and last frame */
export const pedalDown = (possible) => bestNotes(possible);

/**
 * When the pedal is down in the whole recording. Each moment is told by the piece that has it nearest to its middle: a
 * pedal is often held over the edge of a piece, which would then not know the whole of it.
 * @param {{at:number, pedal:[number, number][]}[]} pieces in order
 * @param {number} size
 * @returns {{start:number, end:number}[]} s
 */
export function settlePedal(pieces, size) {
  const out = [];
  pieces.forEach((p, i) => {
    const middle = p.at + size / 2;
    const before = pieces[i - 1];
    const after = pieces[i + 1];
    const from = before ? Math.max(p.at, (before.at + size / 2 + middle) / 2) : -Infinity;
    const to = after ? Math.min(p.at + size, (after.at + size / 2 + middle) / 2) : Infinity;
    for (const [a, b] of p.pedal) {
      const start = Math.max(a, from);
      const end = Math.min(b, to);
      if (end <= start) continue;
      const last = out.at(-1);
      if (last && a < from && start - last.end <= SAME) last.end = end; // held over the edge
      else out.push({ start, end });
    }
  });
  return out.map(({ start, end }) => ({ start: Math.max(0, start) * FRAME, end: end * FRAME }));
}
