// The same song in another key: for a singer, or because it is easier to read there.
import { keyAt, spellChord } from '../music/key-changes.js';
import { pc } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

/** How far a song can be moved, in semitones: into every key once, by the shorter way. */
export const SHIFTS = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5];

const LOWEST = 21; // the keys of a piano
const HIGHEST = 108;

const onPiano = (midi) => (midi < LOWEST ? midi + 12 : midi > HIGHEST ? midi - 12 : midi);

/**
 * Notes `by` semitones higher. What the piano does not have sounds an octave nearer.
 * @template {{midi:number}} T
 * @param {T[]} notes
 * @param {number} by
 * @returns {T[]}
 */
export const moveNotes = (notes, by) => (by ? notes.map((x) => ({ ...x, midi: onPiano(x.midi + by) })) : notes);

/** @typedef {import('../music/theory.js').Key} Key */
/** A key `by` semitones higher. Gb, not F#, as charts have it. @param {Key} key @param {number} by @returns {Key} */
export const moveKey = (key, by) => (by ? { ...key, tonic: pc(key.tonic + by), sharps: undefined } : key);

/** @param {import('../music/theory.js').ChordGuess} chord @param {number} by @param {Key} key the new one */
function moveChord(chord, by, key) {
  if (!chord.symbol) return chord;
  const bass = typeof chord.bass === 'number' ? pc(chord.bass + by) : chord.bass;
  return spellChord({ ...chord, root: pc(chord.root + by), bass, tones: chord.tones.map((p) => pc(p + by)) }, key);
}

/**
 * @param {Arrangement} arr
 * @param {number} by semitones
 * @returns {Arrangement} the same song, higher or lower; arr itself when it stays where it is
 */
export function transpose(arr, by) {
  if (!by) return arr;
  const keys = arr.keys?.map((k) => ({ ...k, key: moveKey(k.key, by) }));
  const key = moveKey(arr.key, by);
  const chords = arr.chords.map((s) => {
    const here = keyAt({ key, keys }, s.start);
    return { ...s, notes: moveNotes(s.notes, by), chord: moveChord(s.chord, by, here), candidates: s.candidates?.map((c) => moveChord(c, by, here)) };
  });
  return {
    ...arr, by: (arr.by ?? 0) + by, key, keys, chords,
    melody: moveNotes(arr.melody, by), voicing: moveNotes(arr.voicing, by), bass: moveNotes(arr.bass, by),
    split: arr.split + by, // the hands keep their notes
  };
}
