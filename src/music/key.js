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

/**
 * Best of the 24 keys by Pearson correlation with the notes' pitch-class weights.
 * @param {Note[]} notes
 * @returns {Key}
 */
export function estimateKey(notes) {
  const w = pcWeights(notes);
  if (!w.some((x) => x > 0)) return { tonic: 0, mode: 'major', score: 0 };
  let best = { tonic: 0, mode: 'major', score: -Infinity };
  for (const [mode, profile] of [['major', KK_MAJOR], ['minor', KK_MINOR]]) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const rotated = w.map((_, p) => profile[pc(p - tonic)]);
      const score = correlation(w, rotated);
      if (score > best.score) best = { tonic, mode, score };
    }
  }
  return best;
}
