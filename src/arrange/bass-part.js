// The part of the bass player of a song: what was heard in the bass alone, in the bars and under the chords of its sheet.
import { engrave } from '../export/engrave.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {import('../music/theory.js').Note} Note */

const STRING = 28; // E1, the lowest string of most basses
const LEGATO = 0.12; // s: a gap this short before the next note is no rest

/** The same line in another key. What had been on the four strings stays on them. @template {{midi:number}} T @param {T[]} notes @param {number} by @returns {T[]} */
export const moveBass = (notes, by) => (by ? notes.map((x) => ({ ...x, midi: x.midi + by + (x.midi >= STRING && x.midi + by < STRING ? 12 : 0) })) : notes);

/**
 * @param {Arrangement} arr the song, in the key that is wanted
 * @param {Note[]} notes the line of the bass, in the same key
 * @returns {Arrangement}
 */
export function bassPart(arr, notes) {
  const { off, compound, shift, measures } = engrave(arr);
  const line = notes.map((x, i) => ({ ...x, end: notes[i + 1]?.start - x.end < LEGATO ? notes[i + 1].start : x.end }));
  return { ...arr, part: 'bass', grid: { off, compound, shift, bars: measures }, melody: [], voicing: [], bass: line, pedal: false, easy: undefined };
}
