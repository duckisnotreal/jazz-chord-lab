// What the sheet shows: every note that was played, shared between the hands.
// The tune is the top line of the right hand; the bass is the lowest line of
// the left. Nothing is left out because it is not in the chord, and nothing is
// added that was not played.
import { handsOf, strikesOf } from './hands.js';
import { withoutChordTops } from './outline.js';
import { crushedIn, rolledChords } from './rolls.js';

/** @typedef {import('../music/theory.js').Note} Note */

const UNDER = 7; // semitones: further down than this, under a held note of the tune, is accompaniment
const LEGATO = 0.15; // s, how long a note of the tune may ring into the next
const NEW_BASS = 6; // s after which a bass that still rings is no longer the bass
const LET_GO = 0.1; // s
const BASS_RANGE = 2; // semitones above the last bass that still count as the bass line

/**
 * The tune: the top note of each strike of the right hand. With the pedal down
 * every note rings on, so a lower note is part of the tune as well, unless it
 * is far under a note that is still held. Of a rolled chord only the last note can be.
 */
function tuneOf(strikes, rolls) {
  const line = [];
  for (const { notes } of strikes) {
    const crushed = crushedIn(notes);
    const top = notes.findLast((x) => !crushed.includes(x));
    if (rolls.get(top)?.notes.some((x) => x.midi > top.midi)) continue;
    const prev = line.at(-1);
    if (prev && prev.midi - top.midi > UNDER) {
      const over = prev.end - top.start;
      if (over > LEGATO || over > (top.end - top.start) / 3) continue;
    }
    line.push(top);
  }
  return line;
}

/** The bass: the lowest note of the left hand where it starts anew, and where the line under the chords moves. */
function bassOf(strikes) {
  const line = [];
  for (const { notes } of strikes) {
    const low = notes[0];
    const prev = line.at(-1);
    if (prev && prev.end > low.start + LET_GO && low.start - prev.start < NEW_BASS && low.midi > prev.midi + BASS_RANGE) continue;
    line.push(low);
  }
  return line;
}

/**
 * @param {Note[]} notes
 * @param {number} split where the hands usually meet
 * @param {any} [handsNet] the network that knows which hand plays what (createHandsNet)
 * @returns {{melody:Note[], voicing:(Note & {hand:'L'|'R'})[], bass:Note[]}}
 */
export function parts(notes, split, handsNet = null) {
  const hands = handsOf(notes, split, handsNet);
  const [left, right] = ['L', 'R'].map((h) => notes.filter((x) => hands.get(x) === h));
  const melody = withoutChordTops(tuneOf(strikesOf(right), rolledChords(left, right)), notes);
  const bass = bassOf(strikesOf(left));
  const used = new Set([...melody, ...bass]);
  const copy = ({ start, end, midi, amp }) => ({ start, end, midi, amp });
  return {
    melody: melody.map((x, i) => ({ ...copy(x), end: Math.min(x.end, melody[i + 1]?.start ?? Infinity) })),
    voicing: notes
      .filter((x) => !used.has(x))
      .map((x) => ({ ...copy(x), hand: hands.get(x) }))
      .sort((a, b) => a.start - b.start || a.midi - b.midi),
    bass: bass.map(copy),
  };
}
