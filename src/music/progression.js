// Viterbi smoothing of chord candidates across a progression.
import { pc } from './theory.js';
import { nameChord, bassPc } from './chords.js';
import { estimateKey } from './key.js';

/** @typedef {import('./theory.js').Key} Key */
/** @typedef {import('./theory.js').ChordGuess} ChordGuess */
/** @typedef {import('./theory.js').ChordSpan} ChordSpan */

const SAME_CHORD = 0.3;
const FIFTH_FALL = 0.4;
const TRITONE_SUB = 0.25;
const BOTH_DIATONIC = 0.1;
// Extra bonus for keeping the same chord while the heard bass note stays.
const HOLD_SAME_BASS = 0.2;
// Only candidates within this of a span's best score take part, so
// progression bonuses choose between near-ties but cannot overturn a clear
// lead (e.g. a heard Ebmaj9 in G major does not become Cm11/Eb).
const LEAD_CAP = 0.3;

const DOMINANTS = new Set([
  '7', '9', '13', '7b9', '7#9', '7#11', '7b13', '7alt', '7sus4', '13sus4',
  '9sus4', '7#5', '9#11', '13#11', '13b9',
]);
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const NATURAL_MINOR = [0, 2, 3, 5, 7, 8, 10];

function diatonic(p, key) {
  return (key.mode === 'minor' ? NATURAL_MINOR : MAJOR_SCALE).includes(pc(p - key.tonic));
}

/** Transition bonus from chord a to chord b. Uses roots (slash basses ignored). */
export function transition(a, b, key) {
  if (a.symbol === '' || b.symbol === '') return 0; // silence is not a chord
  let t = 0;
  if (a.root === b.root && a.quality === b.quality) t += SAME_CHORD;
  const down = pc(a.root - b.root);
  if (down === 7) t += FIFTH_FALL;
  else if (down === 1 && DOMINANTS.has(a.quality)) t += TRITONE_SUB;
  if (diatonic(a.root, key) && diatonic(b.root, key)) t += BOTH_DIATONIC;
  return t;
}

/**
 * Choose one chord per span: Viterbi over each span's top-5 candidates (those
 * within LEAD_CAP of its best), adding transition bonuses to the candidate
 * scores. A span may carry `naming` notes (e.g. with the melody weighted
 * down) that are named instead of its `notes`.
 * @param {{start:number,end:number,notes:import('./theory.js').Note[],naming?:import('./theory.js').Note[]}[]} spans
 * @param {Key} key
 * @returns {ChordSpan[]}
 */
export function smoothChords(spans, key = estimateKey(spans.flatMap((s) => s.notes))) {
  if (!spans.length) return [];
  const naming = spans.map((s) => s.naming ?? s.notes);
  const cands = naming.map((notes) => nameChord(notes, key).candidates);
  const basses = naming.map(bassPc);
  // Spans with no candidates (silence) get a single empty placeholder.
  const options = cands.map((c) => (c.length ? c.filter((x) => x.score >= c[0].score - LEAD_CAP) : [nameChord([], key).best]));
  let prev = options[0].map((c) => c.score);
  const back = [];
  for (let i = 1; i < options.length; i++) {
    const cur = [];
    const ptr = [];
    options[i].forEach((c) => {
      let bestScore = -Infinity;
      let bestJ = 0;
      options[i - 1].forEach((p, j) => {
        let s = prev[j] + transition(p, c, key);
        if (p.symbol !== '' && p.symbol === c.symbol && basses[i] !== null && basses[i] === basses[i - 1]) s += HOLD_SAME_BASS;
        if (s > bestScore) {
          bestScore = s;
          bestJ = j;
        }
      });
      cur.push(bestScore + c.score);
      ptr.push(bestJ);
    });
    prev = cur;
    back.push(ptr);
  }
  let k = prev.indexOf(Math.max(...prev));
  const picks = new Array(spans.length);
  for (let i = spans.length - 1; i >= 0; i--) {
    picks[i] = k;
    if (i > 0) k = back[i - 1][k];
  }
  return spans.map((s, i) => ({
    start: s.start,
    end: s.end,
    notes: s.notes,
    ...(s.naming && { naming: s.naming }),
    chord: options[i][picks[i]],
    candidates: cands[i],
    unsure: false,
  }));
}
