// Songs move to another key, often a step up for the last chorus. The sheet then
// needs another key signature, or half of it is full of accidentals.
import { keyFromChords } from './key.js';
import { pc, spellNote, spellRoot } from './theory.js';

/** @typedef {import('./theory.js').Key} Key */
/** @typedef {import('./theory.js').ChordSpan} ChordSpan */

const SCALE = [0, 2, 4, 5, 7, 9, 11];
// What a new key signature costs. With 7: 69 of 72 pop performances are left alone, and 61
// changes are found when the same songs move to another key halfway; 96% of 588 jazz
// standards keep one signature, as they are printed.
const CHANGE = 7;
const LONGEST = 1.5; // bars, a longer chord does not say more
const SLOW = 100; // beats a minute: a slower song is weighed as if it were this fast, so the count does not matter
const HOME = 0.35; // a chord on I (or vi, the home of the relative minor) speaks for the key
// How long a part must be for a signature of its own, in seconds and in bars of four. `sure` seconds are enough
// for any number of bars: a slow song has few of them, and it can be counted fast or slow.
const PART = { s: 16, bars: 8, sure: 30 };
const VISIT = { s: 28, bars: 15, sure: 45 }; // when it comes home again: the bridge of a jazz tune
const NEXT_DOOR = { s: 45, bars: 24, sure: 90 }; // one flat or sharp more or less: such keys share six of seven notes

/** The scale of a key as the tonic of its major key: A minor and C major have the same signature. */
export const signature = (key) => pc(key.mode === 'minor' ? key.tonic + 3 : key.tonic);

/** How many flats or sharps two signatures differ by. */
const steps = (a, b) => {
  const fifths = pc(7 * (a - b));
  return Math.min(fifths, 12 - fifths);
};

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
 * @param {{change?:number, bpm?:number}} [opts]
 * @returns {{start:number, key:Key}[]} one entry when the key does not change
 */
export function keyChanges(notes, spans, key, { change = CHANGE, bpm = 120 } = {}) {
  const chords = spans.filter((s) => s.chord.symbol !== '');
  const one = [{ start: 0, key }];
  if (chords.length < 8) return one;
  // The best row of signatures, where every change has its price.
  let cost = Array(12).fill(0);
  const from = [];
  for (const s of chords) {
    const weight = Math.min(LONGEST, ((s.end - s.start) * Math.max(bpm, SLOW)) / 240);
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
  const enough = (p, { s, bars, sure }) => long(p) >= sure || (long(p) >= s && (long(p) * bpm) / 240 >= bars);
  parts = parts.filter((p) => enough(p, PART));
  join();
  for (;;) {
    // Going back to a key that has a long part of its own is no visit.
    const known = (p) => parts.some((q) => q !== p && q.sig === p.sig && enough(q, VISIT));
    const visits = parts.filter((p, i) => i && parts[i + 1] && steps(parts[i + 1].sig, parts[i - 1].sig) <= 1 && !enough(p, VISIT) && !known(p));
    if (!visits.length) break;
    const shortest = visits.reduce((a, b) => (long(b) < long(a) ? b : a));
    parts = parts.filter((p) => p !== shortest);
    join();
  }
  // Next door the longer part has the say.
  for (;;) {
    const i = parts.findIndex((p, k) => k && steps(p.sig, parts[k - 1].sig) === 1 && !(enough(p, NEXT_DOOR) && enough(parts[k - 1], NEXT_DOOR)));
    if (i < 0) break;
    const [a, b] = [parts[i - 1], parts[i]];
    parts.splice(i - 1, 2, { sig: (long(a) >= long(b) ? a : b).sig, from: a.from, to: b.to });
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

/** The key the song is in for the longest time. */
export function mainKey(keys, end) {
  const long = (i) => (keys[i + 1]?.start ?? end) - keys[i].start;
  return keys[keys.reduce((best, _, i) => (long(i) > long(best) ? i : best), 0)].key;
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
