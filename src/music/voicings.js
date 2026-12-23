// Suggested jazz voicings: a root (or slash bass) in the left hand and a
// right-hand voicing, for piano.
import { CHORD_TYPES, parseSymbol } from './chords.js';
import { pc } from './theory.js';

/** @typedef {{name:'Shell'|'Shell (7 below)'|'Rootless A'|'Rootless B'|'Drop 2'|'Close'|'Quartal', lh:number[], rh:number[]}} Voicing */

const BY_QUALITY = new Map(CHORD_TYPES.map((t) => [t.quality, t]));

const RH_FLOOR = 60; // the right hand sits at or above middle C
const LOW_FLOORS = [60, 55, 52]; // rootless, drop 2 and quartal may step down to fit under `high`
const MAX_SPAN = 14; // semitones (a 9th): what one hand can hold
const DOMINANT = new Set([
  '7', '9', '13', '13sus4', '7sus4', '7b9', '7#9', '7#11', '7b13', '7alt', '9sus4', '7#5', '9#11', '13#11', '13b9',
]);
// Three stacked 4ths (a fourth one would span 15): 3-6-9, 11-b7-b3 or 1-4-b7.
const QUARTAL_START = new Map([
  ...['6', '69'].map((q) => [q, 4]),
  ...['m7', 'm9', 'm11', 'm13'].map((q) => [q, 5]),
  ...['7sus4', '9sus4', '13sus4'].map((q) => [q, 0]),
]);
const NO_ROOTLESS = new Set(['dim7']);

/** Lowest MIDI note >= floor with pitch class p. */
function lowestAtOrAbove(p, floor) {
  return floor + pc(p - floor);
}

/** Stack pitch classes upward: each note is the lowest one above the previous. */
function stack(pitchClasses, floor) {
  const out = [];
  let prev = floor - 1;
  for (const p of pitchClasses) {
    prev = lowestAtOrAbove(p, prev + 1);
    out.push(prev);
  }
  return out;
}

/** Chord degrees (semitones above the root) the voicing rules need. */
function degrees(type) {
  const { intervals, required, quality } = type;
  const has = (i) => intervals.includes(i);
  const third = required[0];
  const seventh = required[1]; // the 7th, or the 6th when there is no 7th; undefined for triads
  const fifth = [7, 6, 8].find(has);
  const ninth = has(1) ? 1 : has(3) && has(4) ? 3 : quality === 'm7b5' ? 5 : 2;
  // A dominant with a #11 plays it: in place of the 13th, or next to it.
  const thirteenth = has(8) ? 8 : has(6) && has(7) && has(10) && !has(9) ? 6 : 9;
  return { third, seventh, fifth, ninth, thirteenth };
}

/**
 * Sets of four tones for Drop 2, best first: the 3rd and 7th (or 6th) with
 * two more, the tones that name the chord (13 before 9) before the 5th and
 * the root. Never a natural 5th next to a #11 or b13.
 */
function dropTwoTones({ intervals, quality }, { third, seventh, fifth }) {
  if (seventh === undefined) return intervals.length === 4 ? [intervals] : [];
  const extra = quality === '7alt' ? [8, 1] : intervals.filter((i) => ![0, third, fifth, seventh].includes(i)).reverse();
  if (!(fifth === 7 && extra.some((i) => i === 6 || i === 8))) extra.push(fifth);
  extra.push(0);
  const sets = [];
  for (let a = 0; a < extra.length; a++) {
    for (let b = a + 1; b < extra.length; b++) sets.push([third, seventh, extra[a], extra[b]]);
  }
  return sets;
}

/** Drop 2 shapes of four tones that fit one hand: close position, second from the top down an octave. */
function dropTwo(tones) {
  const sorted = [...tones].sort((a, b) => a - b);
  return sorted
    .map((_, k) => {
      const [a, b, c, d] = [...sorted.slice(k), ...sorted.slice(0, k).map((i) => i + 12)];
      return [c - 12, a, b, d];
    })
    .filter((v) => v[3] - v[0] <= MAX_SPAN);
}

/**
 * Suggested voicings for a chord symbol such as 'Dm9', 'Bb7b9' or 'F/A'.
 * lh is a single note (the root, or the slash bass) in the octave from `low`;
 * rh is the right-hand voicing, as low as possible at or above middle C.
 * Voicings that do not fit between low and high are left out.
 * @param {string} symbol
 * @param {{low?:number, high?:number}} [opts]
 * @returns {Voicing[]}
 */
export function suggestVoicings(symbol, opts) {
  const { low = 36, high = 84 } = opts ?? {};
  const parsed = parseSymbol(symbol);
  if (!parsed) return [];
  const { root, quality, bass } = parsed;
  const type = BY_QUALITY.get(quality);
  const d = degrees(type);
  const triad = d.seventh === undefined;
  const at = (interval) => pc(root + interval);
  const lh = [lowestAtOrAbove(bass ?? root, low)];
  const rhFloor = Math.max(RH_FLOOR, low);

  /** @type {Voicing[]} */
  const result = [];
  const add = (name, rh) => {
    const all = [...lh, ...rh];
    if (all.every((m) => m >= low && m <= high)) result.push({ name, lh: [...lh], rh });
  };
  const placed = (intervals) => stack(intervals.map(at), rhFloor);
  // Add a voicing built from a floor, stepping the floor down until it fits.
  const addStepped = (name, build) => {
    for (const f of LOW_FLOORS) {
      const rh = build(Math.max(f, low));
      if ([...lh, ...rh].every((m) => m >= low && m <= high)) return result.push({ name, lh: [...lh], rh });
    }
  };

  if (triad) {
    add('Shell', placed([d.third, d.fifth]));
  } else {
    add('Shell', placed([d.third, d.seventh]));
    if (quality !== 'dim7') add('Shell (7 below)', placed([d.seventh, d.third]));
  }

  if (!triad && !NO_ROOTLESS.has(quality)) {
    let three = d.third;
    let five = DOMINANT.has(quality) ? d.thirteenth : d.fifth;
    const nine = d.ninth;
    if (quality === 'm11') three = 5; // the 11th replaces the 3rd
    const sharp11 = quality === '13#11' ? [6] : [];
    addStepped('Rootless A', (f) => stack([three, ...sharp11, five, d.seventh, nine].map(at), f));
    // 7-9-3-5, in rising order so an 11th in place of the 9th stays inside the octave
    const formB = [d.seventh, nine, three, ...sharp11, five].sort((a, b) => pc(a - d.seventh) - pc(b - d.seventh));
    addStepped('Rootless B', (f) => stack(formB.map(at), f));
  }

  // The lowest shape that fits; a triad or a dim7 has none within MAX_SPAN,
  // so those get the plain close position instead.
  const lowest = (shapes, f) =>
    shapes.map((v) => v.map((i) => i - v[0] + lowestAtOrAbove(at(v[0]), f))).sort((a, b) => a.at(-1) - b.at(-1))[0];
  const shapes = dropTwoTones(type, d).map(dropTwo).find((list) => list.length);
  if (shapes) addStepped('Drop 2', (f) => lowest(shapes, f));
  else add('Close', placed(type.intervals));

  if (QUARTAL_START.has(quality)) {
    const start = at(QUARTAL_START.get(quality));
    addStepped('Quartal', (f) => stack([0, 5, 10].map((x) => start + x), f));
  }

  return result;
}
