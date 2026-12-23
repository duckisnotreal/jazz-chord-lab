// Key estimation: Krumhansl-Kessler profiles correlated with pitch-class weights.
import { pc } from './theory.js';
import { pcWeights } from './chords.js';

/** @typedef {import('./theory.js').Note} Note */
/** @typedef {import('./theory.js').Key} Key */

const KK_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KK_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a, b) {
  const ma = a.reduce((s, x) => s + x, 0) / a.length;
  const mb = b.reduce((s, x) => s + x, 0) / b.length;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

const MAJOR_HOME = new Set(['', '6', '69', 'maj7', 'maj9', 'add9', 'maj13', 'maj7#11', 'maj7#5']);
const DOMINANT = /^(7|9|13)/;
const MINOR_HOME = /^m(?!aj)/;
const HOME_START = 0.08; // the first chord is the key's own
const HOME_END = 0.2; // the last one is
const BLUES = 0.35; // dominant chords on I, IV and V, and I first: a blues in I
const BLUES_SHARE = 0.8; // of the chords
const CADENCE = 0.3; // times the share of chord changes that are V7 - I in the key

/** All 24 keys with their profile correlation. */
function keyScores(notes) {
  const w = pcWeights(notes);
  if (!w.some((x) => x > 0)) return [];
  const out = [];
  for (const [mode, profile] of [['major', KK_MAJOR], ['minor', KK_MINOR]]) {
    for (let tonic = 0; tonic < 12; tonic++) out.push({ tonic, mode, score: correlation(w, w.map((_, p) => profile[pc(p - tonic)])) });
  }
  return out;
}

const top = (keys) => keys.reduce((a, b) => (b.score > a.score ? b : a), { tonic: 0, mode: 'major', score: keys.length ? -Infinity : 0 });

/**
 * Best of the 24 keys by Pearson correlation with the notes' pitch-class weights.
 * @param {Note[]} notes
 * @returns {Key}
 */
export function estimateKey(notes) {
  return top(keyScores(notes));
}

/**
 * The key once the chords are known: the notes, plus where the music starts,
 * where it ends and which chord the dominants lead to. A dominant can be the
 * home chord too (blues).
 * @param {Note[]} notes
 * @param {import('./theory.js').ChordSpan[]} spans
 * @returns {Key}
 */
export function keyFromChords(notes, spans) {
  const chords = spans.map((s) => s.chord).filter((c) => c.symbol !== '');
  const isHome = (c, k) =>
    c.root === k.tonic && (k.mode === 'minor' ? MINOR_HOME.test(c.quality) : MAJOR_HOME.has(c.quality) || DOMINANT.test(c.quality));
  const blue = (c, k) => DOMINANT.test(c.quality) && [0, 5, 7].includes(pc(c.root - k.tonic));
  const isBlues = (k) =>
    k.mode === 'major' && chords[0].root === k.tonic && [0, 5].every((i) => chords.some((c) => pc(c.root - k.tonic) === i)) && chords.filter((c) => blue(c, k)).length >= BLUES_SHARE * chords.length;
  return top(
    keyScores(notes).map((k) => {
      if (!chords.length) return k;
      let cadences = 0;
      chords.forEach((c, i) => {
        if (i && isHome(c, k) && DOMINANT.test(chords[i - 1].quality) && pc(chords[i - 1].root - c.root) === 7) cadences++;
      });
      const bonus =
        (isHome(chords[0], k) ? HOME_START : 0) + (isHome(chords.at(-1), k) ? HOME_END : 0) + (CADENCE * cadences) / Math.max(1, chords.length - 1) + (isBlues(k) ? BLUES : 0);
      return { ...k, score: k.score + bonus };
    }),
  );
}
