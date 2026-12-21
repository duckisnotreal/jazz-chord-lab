// Suggested jazz voicings: a root (or slash bass) in the left hand and a
// right-hand voicing, for piano.
import { CHORD_TYPES, parseSymbol } from './chords.js';
import { pc } from './theory.js';

/** @typedef {{name:'Shell'|'Shell (7 below)'|'Rootless A'|'Rootless B'|'Drop 2'|'Quartal', lh:number[], rh:number[]}} Voicing */

const BY_QUALITY = new Map(CHORD_TYPES.map((t) => [t.quality, t]));

const RH_FLOOR = 60; // the right hand sits at or above middle C
const LOW_FLOORS = [60, 55, 52]; // rootless and quartal may step down to fit under `high`
const DOMINANT = new Set([
  '7', '9', '13', '13sus4', '7sus4', '7b9', '7#9', '7#11', '7b13', '7alt', '9sus4', '7#5', '9#11', '13#11', '13b9',
]);
const QUARTAL_FROM_THIRD = new Set(['6', '69']);
const QUARTAL_FROM_NINTH = new Set(['m7', 'm9', 'm11', 'm13', '7sus4', '9sus4', '13sus4']);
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

/** Shift whole octaves so the lowest note lies in [floor, floor + 11]. */
function settle(midis, floor) {
  let shift = 0;
  const low = Math.min(...midis);
  while (low + shift < floor) shift += 12;
  while (low + shift - 12 >= floor) shift -= 12;
  return midis.map((m) => m + shift);
}

/** Chord degrees (semitones above the root) the voicing rules need. */
function degrees(type) {
  const { intervals, required, quality } = type;
  const has = (i) => intervals.includes(i);
  const third = required[0];
  const seventh = required[1]; // the 7th, or the 6th when there is no 7th; undefined for triads
  const fifth = [7, 6, 8].find(has);
  const ninth = has(1) ? 1 : has(3) && has(4) ? 3 : quality === 'm7b5' ? 5 : 2;
  const thirteenth = has(8) ? 8 : 9;
  const basic = new Set([0, third, fifth, seventh]);
  const color = intervals.filter((i) => !basic.has(i)).pop();
  return { third, seventh, fifth, ninth, thirteenth, color };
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
    addStepped('Rootless A', (f) => stack([three, five, d.seventh, nine].map(at), f));
    addStepped('Rootless B', (f) => stack([d.seventh, nine, three, five].map(at), f));
  }

  // Drop 2: close-position stack (root, 3rd, 5th or colour tone, 7th), then the
  // second note from the top goes down an octave. If the root-position stack
  // would not fit under `high`, try the colour-free stack, then inversions.
  const stacks = triad
    ? [[0, d.third, d.fifth]]
    : [[0, d.third, d.color ?? d.fifth, d.seventh], [0, d.third, d.fifth, d.seventh]];
  const drop2 = (tones) => {
    const rank = (i) => (i === d.color && i < d.seventh ? i + 12 : i);
    const ordered = [...tones].sort((a, b) => rank(a) - rank(b));
    for (let k = 0; k < ordered.length; k++) {
      const close = stack([...ordered.slice(k), ...ordered.slice(0, k)].map(at), rhFloor);
      close[close.length - 2] -= 12;
      const rh = settle(close.sort((a, b) => a - b), rhFloor);
      if (rh.every((m) => m <= high)) return rh;
    }
    return null;
  };
  const dropped = stacks.map(drop2).find(Boolean);
  if (dropped) add('Drop 2', dropped);

  if (QUARTAL_FROM_THIRD.has(quality) || QUARTAL_FROM_NINTH.has(quality)) {
    const start = at(QUARTAL_FROM_THIRD.has(quality) ? d.third : 2);
    addStepped('Quartal', (f) => stack([0, 5, 10, 15].map((x) => start + x), f));
  }

  return result;
}
