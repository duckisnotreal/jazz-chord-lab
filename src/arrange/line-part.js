// The part of the bass player or of the singer of a song: what was heard in the bass or in the voice alone, in the bars and
// under the chords of its sheet.
import { engrave } from '../export/engrave.js';
import { keyAt } from '../music/key-changes.js';
import { inSignature } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {import('../music/theory.js').Note} Note */

const STRING = 28; // E1, the lowest string of most basses
const LEGATO = 0.12; // s: a gap this short before the next note is no rest
const GLIDE = 0.17; // s: so short, and outside the key, it is only the way to the next note
const NEXT = 0.08; // s

const moved = (notes, by, how = (midi) => midi) => (by ? notes.map((x) => ({ ...x, midi: how(x.midi + by, x.midi) })) : notes);

/** The same line in another key. What had been on the four strings of a bass stays on them. @template {{midi:number}} T @param {'bass'|'singer'} part @param {T[]} notes @param {number} by @returns {T[]} */
export const moveLine = (part, notes, by) => moved(notes, by, part === 'bass' ? (to, from) => to + (from >= STRING && to < STRING ? 12 : 0) : undefined);

/** A voice slides into a note from a half step away: that belongs to the note. @param {Note[]} line @param {Arrangement} arr */
function withoutGlides(line, arr) {
  const notes = [...line];
  const out = [];
  for (let i = 0; i < notes.length; i++) {
    const x = notes[i];
    const [before, after] = [out.at(-1), notes[i + 1]];
    if (x.end - x.start < GLIDE && !inSignature(x.midi, keyAt(arr, x.start))) {
      if (after && after.start - x.end < NEXT && Math.abs(after.midi - x.midi) === 1) {
        notes[i + 1] = { ...after, start: x.start };
        continue;
      }
      if (before && x.start - before.end < NEXT && Math.abs(before.midi - x.midi) === 1) {
        out[out.length - 1] = { ...before, end: x.end };
        continue;
      }
    }
    out.push(x);
  }
  return out;
}

/** Nobody sings two notes at once: of those that are written at the same place the longest counts. @param {Arrangement} arr @returns {Arrangement} */
function oneByOne(arr) {
  const { voices, seconds } = engrave(arr);
  const gone = new Set(Object.values(voices).flat().filter((e) => e.notes.length > 1).flatMap((e) => {
    const at = seconds(e.startDiv);
    const here = e.notes.map(({ midi }) => arr.melody.filter((x) => x.midi === midi).reduce((a, b) => (Math.abs(b.start - at) < Math.abs(a.start - at) ? b : a)));
    const longest = here.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
    return here.filter((x) => x !== longest);
  }));
  return gone.size ? { ...arr, melody: arr.melody.filter((x) => !gone.has(x)) } : arr;
}

/**
 * @param {'bass'|'singer'} part
 * @param {Arrangement} arr the song, in the key that is wanted
 * @param {Note[]} notes the line, in the same key
 * @returns {Arrangement}
 */
export function linePart(part, arr, notes) {
  const { off, compound, shift, measures } = engrave(arr);
  const sung = part === 'singer' ? withoutGlides(notes, arr) : notes;
  const line = sung.map((x, i) => ({ ...x, end: sung[i + 1]?.start - x.end < LEGATO ? sung[i + 1].start : x.end }));
  const made = { ...arr, part, grid: { off, compound, shift, bars: measures }, melody: part === 'singer' ? line : [], voicing: [], bass: part === 'bass' ? line : [], pedal: false, easy: undefined };
  return part === 'singer' ? oneByOne(made) : made;
}
