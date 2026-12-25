// Tempo and beat estimate from note onsets, and tap tempo.

import { trackBeats } from './beats.js';
import { beatClock, offbeat, snapper } from './rhythm.js';

/** @typedef {import('../music/theory.js').Note} Note */

const MIN_BPM = 60;
const MAX_BPM = 200;
const BPM_STEP = 0.25;
const DEFAULT = 120;
const MIN_ONSETS = 2;
const ONSET_MERGE = 0.03; // onsets this close are one onset
const KERNEL = 0.02; // seconds, timing tolerance of the autocorrelation
// Mild preference for tempi near 120 bpm, so eighth notes at 100 bpm read as 100, not 200.
const PRIOR_CENTER = 120;
const PRIOR_OCTAVES = 1;
// Among a tempo, its half and its double, the one whose rhythm is plainest to
// write wins: no swing eighths as sixteenths (too slow), no page of empty
// beats (too fast).
const EMPTY_BEAT = 0.35; // cost of a beat with nothing struck
const FAR_TEMPO = 0.3; // cost per beat and octave away from PRIOR_CENTER
// Too few strikes for autocorrelation: the usual gap between them is read as
// a whole number of beats.
const SPARSE = 6;
const SPARSE_BEATS = [1, 2, 4, 8];

/**
 * Merged onsets {t, w}. t is the amp-weighted mean start: the earliest note
 * would put chords early against single notes and blur the beat-to-beat lag.
 * w = log(1 + summed amp), so a big chord does not outweigh the line.
 */
function onsets(notes) {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const out = [];
  for (const x of sorted) {
    const last = out.at(-1);
    if (last && x.start - last.t < ONSET_MERGE) {
      last.amp += x.amp;
      last.sum += x.start * x.amp;
    } else out.push({ t: x.start, amp: x.amp, sum: x.start * x.amp });
  }
  return out.map((o) => ({ t: o.amp > 0 ? o.sum / o.amp : o.t, w: Math.log1p(o.amp) }));
}

const gauss = (d) => Math.exp(-0.5 * (d / KERNEL) ** 2);

/** Weight of a tempo before hearing anything: 1 at PRIOR_CENTER, less further away. */
const prior = (bpm) => Math.exp(-0.5 * (Math.log2(bpm / PRIOR_CENTER) / PRIOR_OCTAVES) ** 2);

/** Onset autocorrelation at a lag in seconds. */
function acfAt(on, lag) {
  let acf = 0;
  for (let i = 0; i < on.length; i++) {
    for (let j = i + 1; j < on.length; j++) {
      const d = on[j].t - on[i].t - lag;
      if (d > 3 * KERNEL) break;
      if (d > -3 * KERNEL) acf += on[i].w * on[j].w * gauss(d);
    }
  }
  return acf;
}

/** How hard the notes are to read when written at this tempo: per beat, without a taste for any tempo. */
export function reading(notes, bpm) {
  const beats = trackBeats(notes, bpm);
  const clock = beatClock(beats, bpm, 0);
  const pos = onsets(notes).map((o) => clock(o.t));
  const { cost, beats: used } = snapper(pos, offbeat(pos));
  const count = Math.max(used, Math.ceil(pos.at(-1) - pos[0]) + 1);
  return { cost, empty: count - used, count, beats };
}

/** Lower is better. */
function readingCost(notes, bpm) {
  const { cost, empty, count } = reading(notes, bpm);
  return cost + EMPTY_BEAT * empty + FAR_TEMPO * count * Math.abs(Math.log2(bpm / PRIOR_CENTER));
}

/**
 * Tempo by onset autocorrelation over 60-200 bpm; beats phase-aligned to the
 * strongest onsets. A single onset gives {bpm:120, beats:[]}.
 * @param {Note[]} notes
 * @returns {{bpm:number, beats:number[]}}
 */
export function estimateTempo(notes) {
  const on = onsets(notes);
  if (on.length < MIN_ONSETS) return { bpm: DEFAULT, beats: [] };

  const strongest = Math.max(...on.map((o) => o.w));
  const strong = on.filter((o) => o.w >= strongest / 2);
  let bpm;
  if (strong.length >= 2 && strong.length < SPARSE) {
    const gaps = strong.slice(1).map((o, i) => o.t - strong[i].t).sort((a, b) => a - b);
    const gap = gaps[gaps.length >> 1];
    const far = (v) => Math.abs(Math.log2(v / PRIOR_CENTER));
    bpm = SPARSE_BEATS.map((n) => (60 * n) / gap).reduce((a, b) => (far(b) < far(a) ? b : a));
    bpm = Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
  } else {
    let best = 0;
    for (let v = MIN_BPM; v <= MAX_BPM; v += BPM_STEP) {
      const score = acfAt(on, 60 / v) * prior(v);
      if (score > best) [best, bpm] = [score, v];
    }
    if (!bpm) return { bpm: DEFAULT, beats: [] };
    const options = [bpm, bpm / 2, bpm * 2, bpm * 1.5, bpm / 1.5].filter((v) => v >= MIN_BPM && v <= MAX_BPM);
    const costs = options.map((v) => readingCost(notes, v));
    bpm = options[costs.indexOf(Math.min(...costs))];
  }

  const period = 60 / bpm;
  // Phase: the onset whose grid catches the most onset weight.
  let phase = on[0].t;
  let phaseScore = -1;
  for (const o of on) {
    let s = 0;
    for (const p of on) {
      const r = (((p.t - o.t) % period) + period) % period;
      s += p.w * gauss(Math.min(r, period - r));
    }
    if (s > phaseScore) {
      phaseScore = s;
      phase = o.t;
    }
  }
  const first = on[0].t;
  const end = Math.max(...notes.map((x) => x.end));
  let t = phase - Math.floor((phase - first + KERNEL) / period) * period;
  const beats = [];
  for (; t < end; t += period) beats.push(t);
  return { bpm, beats };
}

/**
 * Tap tempo: median interval between taps, as bpm. Fewer than 2 taps give 0.
 * @param {number[]} times seconds
 */
export function tapTempo(times) {
  const iv = [];
  for (let i = 1; i < times.length; i++) iv.push(times[i] - times[i - 1]);
  if (!iv.length) return 0;
  iv.sort((a, b) => a - b);
  const mid = iv.length >> 1;
  const median = iv.length % 2 ? iv[mid] : (iv[mid - 1] + iv[mid]) / 2;
  return median > 0 ? 60 / median : 0;
}
