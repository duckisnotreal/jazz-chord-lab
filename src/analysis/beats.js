// Follow the beat through a performance: a player is never exactly on a fixed grid.

/** @typedef {import('../music/theory.js').Note} Note */

const FRAME = 0.01; // s
const SIGMA = 0.02; // s, onset timing tolerance
const TIGHTNESS = 100; // cost of (log of) a beat's length against the tempo
const PULL = 0.04; // s, a beat lands on the onsets this close to it
const LOW = 55;
const AGAIN_WEIGHT = 0.4;
const SAME_AMP = 1.2;
const LOW_WEIGHT = 1.5; // bass notes mark the beat more than the melody does

/**
 * Low notes heard again the moment the same note ends, with their first
 * strike. A held bass is often heard again when a chord is struck over it.
 * @returns {[Note, Note][]} [repeat, note before it] in time order
 */
function restruckLows(notes) {
  const last = new Map();
  const out = [];
  for (const x of notes.filter((x) => x.midi < LOW).sort((a, b) => a.start - b.start)) {
    const prev = last.get(x.midi);
    if (prev && x.start - prev.end < 0.02 && x.amp < SAME_AMP * prev.amp) out.push([x, prev]);
    last.set(x.midi, x);
  }
  return out;
}

/**
 * Join a low note heard again off the beat, under a chord struck there, to the
 * note before it: basses repeat on the beat, chords are what comes between.
 * @param {Note[]} notes
 * @param {number[]} beats
 * @returns {Note[]} the same list when there is nothing to join
 */
export function holdBass(notes, beats) {
  if (beats.length < 2) return notes;
  const end = new Map();
  const gone = new Map();
  for (const [x, prev] of restruckLows(notes)) {
    const i = beats.findLastIndex((b) => b <= x.start);
    if (i < 0 || i + 1 >= beats.length) continue;
    const at = (x.start - beats[i]) / (beats[i + 1] - beats[i]);
    if (at < 0.25 || at > 0.8 || !notes.some((y) => y.midi > x.midi + 5 && Math.abs(y.start - x.start) < 0.05)) continue;
    const first = gone.get(prev) ?? prev;
    gone.set(x, first);
    end.set(first, Math.max(end.get(first) ?? first.end, x.end));
  }
  return gone.size ? notes.filter((x) => !gone.has(x)).map((x) => (end.has(x) ? { ...x, end: end.get(x) } : x)) : notes;
}

/**
 * Swing goes long-short. Notes that fall a third into the beat, not two
 * thirds, mean the beats sit on the offbeats (chords struck between the beats
 * are louder than what is on them).
 * @returns {number} how far into the beat the true beat is, or 0
 */
function shortLong(times, beats) {
  const between = [];
  let i = 0;
  for (const t of times) {
    while (i + 2 < beats.length && beats[i + 1] <= t) i++;
    const f = (t - beats[i]) / (beats[i + 1] - beats[i]);
    if (f > 0.15 && f < 0.85) between.push(f);
  }
  const early = between.filter((f) => f > 0.24 && f < 0.43).sort((a, b) => a - b);
  return early.length >= 4 && early.length > 0.7 * between.length && early.length > beats.length / 3 ? early[early.length >> 1] : 0;
}

/**
 * Beat times by dynamic programming (Ellis 2007): beats fall on strong onsets
 * while their spacing stays close to the tempo. Covers all notes.
 * @param {Note[]} notes
 * @param {number} bpm
 * @returns {number[]} increasing times, the first at or before the first onset
 */
export function trackBeats(notes, bpm) {
  if (!notes.length) return [];
  const period = 60 / bpm;
  const again = new Set(restruckLows(notes).map(([x]) => x));
  const weight = (x) => (again.has(x) ? AGAIN_WEIGHT : x.midi < LOW ? LOW_WEIGHT : 1);
  const on = notes.map((x) => ({ t: x.start, w: Math.sqrt(x.amp) * weight(x) })).sort((a, b) => a.t - b.t);
  const first = on[0].t;
  const end = Math.max(...notes.map((x) => x.end));
  const n = Math.ceil((on.at(-1).t - first) / FRAME) + 1;

  const env = new Float64Array(n);
  const reach = Math.ceil((3 * SIGMA) / FRAME);
  for (const { t, w } of on) {
    const c = Math.round((t - first) / FRAME);
    for (let i = Math.max(0, c - reach); i <= Math.min(n - 1, c + reach); i++) env[i] += w * Math.exp(-0.5 * ((first + i * FRAME - t) / SIGMA) ** 2);
  }
  const peaks = [...env].filter((v) => v > 0.1);
  const mean = peaks.reduce((s, v) => s + v, 0) / Math.max(1, peaks.length);
  // A thick chord is one strong onset, not many.
  for (let i = 0; i < n; i++) env[i] = Math.min(2, env[i] / (mean || 1));

  const lo = Math.max(1, Math.round((0.6 * period) / FRAME));
  const hi = Math.round((1.6 * period) / FRAME);
  const cost = Array.from({ length: hi + 1 }, (_, d) => (d < lo ? Infinity : TIGHTNESS * Math.log((d * FRAME) / period) ** 2));
  const score = new Float64Array(n);
  const from = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = 0;
    for (let d = lo; d <= hi && d <= i; d++) {
      const s = score[i - d] - cost[d];
      if (s > best) {
        best = s;
        from[i] = i - d;
      }
    }
    score[i] = env[i] + best;
  }
  let k = n - 1;
  for (let i = Math.max(0, n - 1 - Math.round(period / FRAME)); i < n; i++) if (score[i] > score[k]) k = i;
  const beats = [];
  for (; k >= 0; k = from[k]) beats.unshift(first + k * FRAME);

  // Land exactly on the onsets a beat was drawn to.
  const pull = (list) => list.map((b) => {
    let sum = 0;
    let w = 0;
    for (const o of on) {
      if (o.t > b + PULL) break;
      if (o.t < b - PULL) continue;
      sum += o.t * o.w;
      w += o.w;
    }
    return w ? sum / w : b;
  });
  let out = pull(beats);
  const early = shortLong(on.map((o) => o.t), out);
  if (early) out = pull(out.map((b, i) => b + early * ((out[i + 1] ?? b + period) - b)));
  while (out[0] - first > SIGMA) out.unshift(out[0] - period);
  while (out.at(-1) + period < end) out.push(out.at(-1) + period);
  return out.map((t) => Math.round(t * 1e6) / 1e6);
}
