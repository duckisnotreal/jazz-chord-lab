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

/** Merged onsets {t, w}, w = summed amp. */
function onsets(notes) {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const out = [];
  for (const x of sorted) {
    const last = out.at(-1);
    if (last && x.start - last.t < ONSET_MERGE) last.w += x.amp;
    else out.push({ t: x.start, w: x.amp });
  }
  return out;
}

const gauss = (d) => Math.exp(-0.5 * (d / KERNEL) ** 2);

/**
 * Tempo by onset autocorrelation over 60-200 bpm; beats phase-aligned to the
 * strongest onsets. Too few onsets give {bpm:120, beats:[]}.
 * @param {Note[]} notes
 * @returns {{bpm:number, beats:number[]}}
 */
export function estimateTempo(notes) {
  const on = onsets(notes);
  if (on.length < MIN_ONSETS) return { bpm: DEFAULT, beats: [] };

  let best = { bpm: DEFAULT, score: 0 };
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += BPM_STEP) {
    const lag = 60 / bpm;
    let acf = 0;
    for (let i = 0; i < on.length; i++) {
      for (let j = i + 1; j < on.length; j++) {
        const d = on[j].t - on[i].t - lag;
        if (d > 3 * KERNEL) break;
        if (d > -3 * KERNEL) acf += on[i].w * on[j].w * gauss(d);
      }
    }
    const prior = Math.exp(-0.5 * (Math.log2(bpm / PRIOR_CENTER) / PRIOR_OCTAVES) ** 2);
    if (acf * prior > best.score) best = { bpm, score: acf * prior };
  }
  if (best.score === 0) return { bpm: DEFAULT, beats: [] };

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
