// Songs move to another key, often a step up for the last chorus. The sheet then
// needs another key signature, or half of it is full of accidentals.
import { keyFromChords } from './key.js';
import { pc, spellNote, spellRoot } from './theory.js';

/** @typedef {import('./theory.js').Key} Key */
/** @typedef {import('./theory.js').ChordSpan} ChordSpan */

const SCALE = [0, 2, 4, 5, 7, 9, 11];
// What a new key signature costs. With 7: 69 of 72 pop performances are left alone, and 64
// changes are found when the same songs move to another key halfway; 96% of
// 588 jazz standards at a medium tempo keep one signature, as they are printed.
const CHANGE = 7;
const LONGEST = 4; // s, a longer chord does not say more
const HOME = 0.35; // a chord on I (or vi, the home of the relative minor) speaks for the key
const SHORTEST = 16; // s, less is no change of key
const VISIT = 28; // s, nor is the bridge of a jazz tune, that comes home again

/** The scale of a key as the tonic of its major key: A minor and C major have the same signature. */
export const signature = (key) => pc(key.mode === 'minor' ? key.tonic + 3 : key.tonic);

/** How badly a chord fits each of the 12 signatures. */
function misfit(chord) {
  return Array.from({ length: 12 }, (_, major) => {
    const outside = chord.tones.filter((p) => !SCALE.includes(pc(p - major))).length;
    const degree = pc(chord.root - major);
    return outside - (degree === 0 || degree === 9 ? HOME : 0);
  });
}

/**
 * The keys of a song in order: where each starts (seconds) and what it is.
 * @param {import('./theory.js').Note[]} notes
 * @param {ChordSpan[]} spans
 * @param {Key} key the key of the whole song
 * @param {{change?:number}} [opts]
 * @returns {{start:number, key:Key}[]} one entry when the key does not change
 */
export function keyChanges(notes, spans, key, { change = CHANGE } = {}) {
  const chords = spans.filter((s) => s.chord.symbol !== '');
  const one = [{ start: 0, key }];
  if (chords.length < 8) return one;
  // The best row of signatures, where every change has its price.
  let cost = Array(12).fill(0);
  const from = [];
  for (const s of chords) {
    const weight = Math.min(LONGEST, s.end - s.start) / 2;
    const bad = misfit(s.chord);
    const best = cost.indexOf(Math.min(...cost));
    const back = cost.map((c, k) => (c <= cost[best] + change ? k : best));
    cost = cost.map((c, k) => Math.min(c, cost[best] + change) + weight * bad[k]);
    from.push(back);
  }
  const row = [];
  let k = cost.indexOf(Math.min(...cost));
  for (let i = chords.length - 1; i >= 0; i--) {
    row[i] = k;
    k = from[i][k];
  }
  let parts = [];
  row.forEach((sig, i) => (parts.at(-1)?.sig === sig ? (parts.at(-1).to = i) : parts.push({ sig, from: i, to: i })));
  const long = (p) => chords[p.to].end - chords[p.from].start;
  const join = () => {
    parts = parts.reduce((out, p) => {
      if (out.at(-1)?.sig === p.sig) out[out.length - 1] = { ...out.at(-1), to: p.to };
      else out.push(p);
      return out;
    }, []);
  };
  parts = parts.filter((p) => long(p) >= SHORTEST);
  join();
  for (;;) {
    const visits = parts.filter((p, i) => i && parts[i + 1]?.sig === parts[i - 1].sig && long(p) < VISIT);
    if (!visits.length) break;
    const shortest = visits.reduce((a, b) => (long(b) < long(a) ? b : a));
    parts = parts.filter((p) => p !== shortest);
    join();
  }
  if (parts.length < 2) return one;
  return parts.map((p, i) => {
    const start = i ? chords[p.from].start : 0;
    const end = parts[i + 1] ? chords[parts[i + 1].from].start : Infinity;
    const here = chords.filter((s) => s.start >= start && s.start < end);
    const found = keyFromChords(notes.filter((x) => x.start >= start && x.start < end), here);
    // The signature is sure; major or minor is the one with this signature.
    const minor = signature(found) === p.sig ? found.mode === 'minor' : here.filter((s) => pc(s.chord.root - p.sig) === 9).length > here.filter((s) => s.chord.root === p.sig).length;
    return { start, key: { tonic: minor ? pc(p.sig + 9) : p.sig, mode: minor ? 'minor' : 'major' } };
  });
}

/** The key at a moment of the song. @param {{key:Key, keys?:{start:number, key:Key}[]}} arr */
export const keyAt = (arr, t) => arr.keys?.findLast((k) => k.start <= t + 0.01)?.key ?? arr.key;

/** The same chord with its symbol spelled in another key: G#7 in E, Ab7 in Db. */
export function spellChord(chord, key) {
  if (!chord.symbol) return chord;
  const { root, quality, bass, tones } = chord;
  const symbol = spellRoot(root, key, quality) + quality;
  if (bass === null || bass === undefined) return { ...chord, symbol };
  const under = tones.includes(pc(bass)) ? spellNote(bass, key, { ...chord, symbol }) : spellRoot(bass, key);
  return { ...chord, symbol: `${symbol}/${under}` };
}
