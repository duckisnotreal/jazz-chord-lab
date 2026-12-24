// Which beat of the bar is each beat? Chord changes and bass notes tell most, but
// beats 1 and 3 look alike in many songs. A very small network weighs what
// happens on each beat and on the beats around it: how long the new chord lasts,
// how low and long the bass note is, the melody, how loud and full the beat is.
import { AROUND, BIAS, MEAN, OUT, OUT_BIAS, SCALE, SLIP, WEIGHTS } from './bar-weights.js';

const NEAR = 0.3; // of a beat
const LONG = 2; // the cap for lengths: of 4 beats for a chord, of 2 for a note
const LOW = 52; // E3
const CLUES = 20;
const PER_BAR = 4;
const RING = 4; // s, how far back a held note is looked for
// The beat network (beat-net.js) has an opinion too: it hears more of the music around each beat.
const SAID = 0.8; // what it counts for
const SURE = 6; // log odds; surer than this counts no more
const SILENT = -3; // for a beat where nothing is struck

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

/** For each beat how well it fits as beat 1, 2, 3 and 4 of the bar. */
function read(clues, n) {
  const at = (b, c) => (b < 0 || b >= n ? 0 : (clues[b * CLUES + c] - MEAN[c]) / SCALE[c]);
  return Array.from({ length: n }, (_, b) => {
    const hidden = WEIGHTS.map((row, h) => {
      let s = BIAS[h];
      for (let k = 0; k <= 2 * AROUND; k++) for (let c = 0; c < CLUES; c++) s += row[k * CLUES + c] * at(b + k - AROUND, c);
      return Math.tanh(s);
    });
    return OUT.map((row, p) => row.reduce((s, w, h) => s + w * hidden[h], OUT_BIAS[p]));
  });
}

/**
 * The place in the bar (0 = beat 1) of every beat: the best count through the
 * song, that may slip where the beats clearly say so.
 * @param {number[]} beats
 * @param {{chords:any[], bass:any[], melody:any[], notes:any[]}} played
 * @param {number} first the first beat 1 as the votes have it
 * @param {((t:number)=>number|null)|null} [said] what the beat network says about a bar starting there, see barsSaid
 * @returns {number[]}
 */
export function placeBeats(beats, played, first, said = null) {
  const fits = read(barClues(beats, played, first), beats.length);
  if (said) beats.forEach((t, i) => (fits[i][0] += SAID * Math.max(-SURE, Math.min(SURE, said(t) ?? SILENT))));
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
