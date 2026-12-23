// Tempo and beat estimate from note onsets, and tap tempo.

/** @typedef {import('../music/theory.js').Note} Note */

const MIN_BPM = 60;
const MAX_BPM = 200;
const BPM_STEP = 0.25;
const DEFAULT = 120;
const MIN_ONSETS = 4;
const ONSET_MERGE = 0.03; // onsets this close are one onset
const KERNEL = 0.02; // seconds, timing tolerance of the autocorrelation
// Mild preference for tempi near 120 bpm, so eighth notes at 100 bpm read as 100, not 200.
const PRIOR_CENTER = 120;
const PRIOR_OCTAVES = 1;
// Double time wins when its autocorrelation is at least this share of the
// best tempo's, and either its own beats are subdivided (swing at 160 with
// comping on 1 and 3 is not 80) or the prior favours it (a quarter-note line
// at 132 with a chord every other beat is not 66). A bare line of eighths at
// 100 meets neither, so it is not read as quarters at 200.
const DOUBLE_SHARE = 0.6;
const DOUBLE_SUBDIVISION = 0.25;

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

/** Whether beats of this period are subdivided: onsets a half, third or two thirds of a beat apart. */
function subdivided(on, period) {
  const base = acfAt(on, period);
  const sub = Math.max(acfAt(on, period / 2), acfAt(on, period / 3), acfAt(on, (2 * period) / 3));
  return base > 0 && sub / base >= DOUBLE_SUBDIVISION;
}

/**
 * Tempo by onset autocorrelation over 60-200 bpm; beats phase-aligned to the
 * strongest onsets. Too few onsets give {bpm:120, beats:[]}.
 * @param {Note[]} notes
 * @returns {{bpm:number, beats:number[]}}
 */
export function estimateTempo(notes) {
  const on = onsets(notes);
  if (on.length < MIN_ONSETS) return { bpm: DEFAULT, beats: [] };

  let best = { bpm: DEFAULT, score: 0, acf: 0 };
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += BPM_STEP) {
    const acf = acfAt(on, 60 / bpm);
    const score = acf * prior(bpm);
    if (score > best.score) best = { bpm, score, acf };
  }
  if (best.score === 0) return { bpm: DEFAULT, beats: [] };
  const double = best.bpm * 2;
  if (
    double <= MAX_BPM &&
    acfAt(on, 60 / double) >= DOUBLE_SHARE * best.acf &&
    (prior(double) > prior(best.bpm) || subdivided(on, 60 / double))
  ) {
    best = { ...best, bpm: double };
  }

  const period = 60 / best.bpm;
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
  return { bpm: best.bpm, beats };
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
