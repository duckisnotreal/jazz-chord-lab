// Which beat of the bar is each beat? Chord changes and bass notes tell most, but
// beats 1 and 3 look alike in many songs. A small network reads through the whole
// song, forwards and backwards, and weighs what happens on each beat: how long the
// new chord lasts, how low and long the bass note is, the melody, how loud and full
// the beat is.
import { DATA, HIDDEN, MEAN, SCALE, SLIP, STEP, WIDE } from './bar-weights.js';

const NEAR = 0.3; // of a beat
const LONG = 2; // the cap for lengths: of 4 beats for a chord, of 2 for a note
const LOW = 52; // E3
const CLUES = 20;
const PER_BAR = 4;
const RING = 4; // s, how far back a held note is looked for

const mean = (list, none) => (list.length ? list.reduce((a, x) => a + x, 0) / list.length : none);

/**
 * What each beat has to say: a row of CLUES numbers per beat.
 * @param {number[]} beats
 * @param {{chords:any[], bass:any[], melody:any[], notes:any[]}} played
 * @param {number} first the first beat 1 as the votes have it
 */
export function barClues(beats, { chords, bass, melody, notes }, first) {
  const n = beats.length;
  const out = new Float32Array(n * CLUES);
  if (n < 2) return out;
  const gap = (i) => (i + 1 < n ? beats[i + 1] - beats[i] : beats[i] - beats[i - 1]);
  const where = (t) => {
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (beats[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    const off = (t - beats[lo]) / gap(lo);
    return off > 0.5 && lo + 1 < n ? [lo + 1, off - 1] : [lo, off];
  };
  const put = (t, clue, value, join) => {
    const [b, off] = where(t);
    if (Math.abs(off) <= NEAR) out[b * CLUES + clue] = join(out[b * CLUES + clue], value);
  };
  const most = (t, clue, value) => put(t, clue, value, Math.max);
  const sum = (t, clue, value) => put(t, clue, value, (a, b) => a + b);
  const lasts = (x, beatsLong) => Math.min(LONG, (x.end - x.start) / beatsLong / gap(where(x.start)[0]));

  let prev = null;
  for (const s of chords) {
    if (s.chord.symbol === '') continue;
    if (s.chord.symbol !== prev?.symbol) {
      most(s.start, 0, 1);
      most(s.start, 1, lasts(s, 4));
    }
    if (s.chord.root !== prev?.root) most(s.start, 2, 1);
    prev = s.chord;
  }
  const middle = mean(bass.map((x) => x.midi), 45);
  for (const x of bass) {
    most(x.start, 3, 1);
    most(x.start, 4, lasts(x, 2));
    most(x.start, 5, Math.max(-1, Math.min(1, (middle - x.midi) / 12)));
  }
  for (const x of melody) {
    most(x.start, 6, 1);
    most(x.start, 7, lasts(x, 2));
  }
  const level = mean(notes.map((x) => x.amp), 1) || 1;
  for (const x of notes) {
    sum(x.start, 8, 1 / 4);
    sum(x.start, 9, x.amp / level / 4);
    most(x.start, 10, x.amp / level);
    if (x.midi < LOW) sum(x.start, 11, 1 / 2);
    const [b, off] = where(x.start);
    const at = off >= 0 ? b : b - 1; // the beat it is played after
    if (at >= 0) out[at * CLUES + 12] += 1 / 8;
  }
  // Notes held over the beat.
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let from = 0;
  for (let b = 0; b < n; b++) {
    while (from < sorted.length && sorted[from].end < beats[b] - RING) from++;
    for (let i = from; i < sorted.length && sorted[i].start < beats[b] - 0.08; i++) if (sorted[i].end > beats[b] + 0.08) out[b * CLUES + 13] += 1 / 8;
  }
  const root = beats.map((t) => chords.findLast((s) => s.start <= t + 0.1)?.chord.root ?? -1);
  for (let b = 0; b < n; b++) {
    if (b && root[b] !== root[b - 1]) out[b * CLUES + 14] = 1;
    if (b < 2 || b > n - 3) out[b * CLUES + 15] = 1;
    out[b * CLUES + 16 + ((((b - first) % PER_BAR) + PER_BAR) % PER_BAR)] = 1;
  }
  return out;
}

/** The weights, kept as text: two bytes a number, one list after the other. */
function unpack() {
  const text = atob(DATA);
  let at = 0;
  const take = (n) => Float32Array.from({ length: n }, () => {
    const v = text.charCodeAt(at++) | (text.charCodeAt(at++) << 8);
    return ((v << 16) >> 16) * STEP;
  });
  const reader = () => ({ x: take(3 * HIDDEN * HIDDEN), h: take(3 * HIDDEN * HIDDEN), xb: take(3 * HIDDEN), hb: take(3 * HIDDEN) });
  return { near: take(HIDDEN * CLUES * WIDE), nearB: take(HIDDEN), on: reader(), back: reader(), out: take(PER_BAR * 2 * HIDDEN), outB: take(PER_BAR) };
}

/** row `r` of a matrix times a list */
const dot = (m, r, v) => {
  let s = 0;
  for (let k = 0; k < v.length; k++) s += m[r * v.length + k] * v[k];
  return s;
};
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** One pass through the song (a gated recurrent unit): what is remembered at every beat. */
function pass({ x, h, xb, hb }, rows, order) {
  const out = [];
  let mind = new Float32Array(HIDDEN);
  for (const b of order) {
    const v = rows[b];
    const next = new Float32Array(HIDDEN);
    for (let i = 0; i < HIDDEN; i++) {
      const gate = (g) => dot(x, g * HIDDEN + i, v) + xb[g * HIDDEN + i];
      const held = (g) => dot(h, g * HIDDEN + i, mind) + hb[g * HIDDEN + i];
      const reset = sigmoid(gate(0) + held(0));
      const keep = sigmoid(gate(1) + held(1));
      next[i] = (1 - keep) * Math.tanh(gate(2) + reset * held(2)) + keep * mind[i];
    }
    out[b] = mind = next;
  }
  return out;
}

let net;

/** For each beat how well it fits as beat 1, 2, 3 and 4 of the bar, read through the song in both directions. */
function read(clues, n) {
  net ??= unpack();
  const { near, nearB, out, outB } = net;
  const rows = Array.from({ length: n }, (_, b) =>
    Float32Array.from({ length: HIDDEN }, (_, h) => {
      let s = nearB[h];
      for (let k = 0; k < WIDE; k++) {
        const at = b + k - (WIDE - 1) / 2;
        if (at < 0 || at >= n) continue;
        for (let c = 0; c < CLUES; c++) s += near[(h * CLUES + c) * WIDE + k] * ((clues[at * CLUES + c] - MEAN[c]) / SCALE[c]);
      }
      return Math.tanh(s);
    }));
  const beats = rows.map((_, b) => b);
  const on = pass(net.on, rows, beats);
  const back = pass(net.back, rows, [...beats].reverse());
  return rows.map((_, b) => {
    const both = [...on[b], ...back[b]];
    return Array.from({ length: PER_BAR }, (_, p) => dot(out, p, both) + outB[p]);
  });
}

/**
 * The place in the bar (0 = beat 1) of every beat: the best count through the
 * song, that may slip where the beats clearly say so.
 * @param {number[]} beats
 * @param {{chords:any[], bass:any[], melody:any[], notes:any[]}} played
 * @param {number} first the first beat 1 as the votes have it
 * @returns {number[]}
 */
export function placeBeats(beats, played, first) {
  const fits = read(barClues(beats, played, first), beats.length);
  let score = Array(PER_BAR).fill(0);
  const from = [];
  for (const [i, fit] of fits.entries()) {
    const back = [];
    score = fit.map((f, p) => {
      let best = -Infinity;
      for (let q = 0; q < PER_BAR; q++) {
        const s = score[q] - (!i || p === (q + 1) % PER_BAR ? 0 : SLIP);
        if (s > best) [best, back[p]] = [s, q];
      }
      return best + f;
    });
    from.push(back);
  }
  const out = [];
  let p = score.indexOf(Math.max(...score));
  for (let i = beats.length - 1; i >= 0; i--) {
    out[i] = p;
    p = from[i][p];
  }
  return out;
}
