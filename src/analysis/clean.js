// Tidy the detected notes before arranging: drop what the model hears but
// nobody played. The limits come from comparing the model's notes with the
// true ones on piano-sample recordings (ballad, swing, stride, blues).

import { isOvertone, onlyStruck } from './strikes.js';

/** @typedef {import('../music/theory.js').Note} Note */

const TOGETHER = 0.04; // s, notes struck as one chord
const RING_GAP = 0.05; // s
const RING_SHARE = 0.75; // a real repeat was never under 0.78 of the note before, a false one mostly was
const MIDDLE_C = 60;
const ALONE_SHARE = 0.98;
const FAINT = 0.46; // a real note on its own was 0.49 or louder
const FAINT_SHARE = 0.85; // of the median, for quiet recordings
const OVERTONES = new Set([12, 19, 24, 28, 31, 34, 36]); // semitones above the fundamental
const HIGH = 84; // up here an overtone can sound long and fairly loud
const HIGH_SHARE = 0.85;
const TWELFTHS = new Set([19, 24, 28, 31, 34, 36]); // not 12: octaves are played up there
const FAINT_OCTAVE = 78;
const FAINT_OCTAVE_SHARE = 0.65;
const OVERTONE_SHARE = 0.5;
const OVERTONE_DUR = 0.22; // s
const LOW = 50; // a short soft note down here, inside a longer low note, is rumble
const RUMBLE_DUR = 0.3; // s
const RUMBLE_SHARE = 0.75;
const BLIP_DUR = 0.17; // s, a lone low note this short ...
const BLIP = 0.55; // ... and softer than this is noise
const DEEP = 48; // the octave above a bass this low sounds by itself
const CHORD_SIZE = 4;

/**
 * @param {Note[]} notes
 * @param {{pcm:Float32Array, sr:number, tune?:number}} [recording] to check that each note was really struck
 * @returns {Note[]} new notes in time order; the input is not changed
 */
export function cleanNotes(notes, recording) {
  let sorted = notes.map((x) => ({ ...x })).sort((a, b) => a.start - b.start || a.midi - b.midi);
  if (recording?.pcm?.length) sorted = onlyStruck(sorted, recording.pcm, recording.sr, recording.tune);
  if (!sorted.length) return [];
  const len = (x) => x.end - x.start;

  const near = (x) => sorted.filter((y) => Math.abs(y.start - x.start) < TOGETHER);
  /** Whether a whole chord is struck again: a softer second strike is then real. */
  const again = (x, prev) => {
    const before = near(prev);
    if (before.length < 3) return false;
    const now = near(x);
    return before.every((y) => now.some((z) => z.midi === y.midi));
  };

  // A softer repeat right where the same note ends: the first one is still ringing.
  const last = new Map();
  let out = [];
  for (const x of sorted) {
    const prev = last.get(x.midi);
    // A low note repeated alone and softer is ringing too; higher up it can be a repeated melody note.
    const alone = x.midi < MIDDLE_C && !sorted.some((y) => y !== x && Math.abs(y.start - x.start) < TOGETHER);
    if (prev && x.start - prev.end < RING_GAP && !again(x, prev) && x.amp < (alone ? ALONE_SHARE : RING_SHARE) * prev.amp) {
      if (!isOvertone(x, sorted)) prev.end = Math.max(prev.end, x.end);
      continue;
    }
    last.set(x.midi, x);
    out.push(x);
  }

  const amps = out.map((x) => x.amp).sort((a, b) => a - b);
  const faint = Math.min(FAINT, FAINT_SHARE * amps[amps.length >> 1]);
  const longest = Math.max(...out.map(len));
  /** Notes struck with the i-th note of a list. */
  const partners = (list, i) => {
    const got = [];
    for (let j = i - 1; j >= 0 && list[i].start - list[j].start < TOGETHER; j--) got.push(list[j]);
    for (let j = i + 1; j < list.length && list[j].start - list[i].start < TOGETHER; j++) got.push(list[j]);
    return got;
  };
  /** Whether test(y) holds for a note that began earlier and still sounds at the i-th. */
  const ringing = (list, i, test) => {
    const x = list[i];
    for (let j = i - 1; j >= 0 && list[j].start > x.start - longest; j--) {
      if (list[j].start < x.start - TOGETHER && list[j].end > x.start + TOGETHER && test(list[j])) return true;
    }
    return false;
  };

  out = out.filter((x, i, list) => {
    const chord = partners(list, i);
    if (chord.some((y) => OVERTONES.has(x.midi - y.midi) && x.amp < OVERTONE_SHARE * y.amp) && len(x) < OVERTONE_DUR) return false;
    if (x.midi >= HIGH && chord.some((y) => TWELFTHS.has(x.midi - y.midi) && x.amp < HIGH_SHARE * y.amp)) return false;
    if (x.midi >= FAINT_OCTAVE && x.amp < faint && chord.some((y) => x.midi - y.midi === 12 && x.amp < FAINT_OCTAVE_SHARE * y.amp)) return false;
    if (x.midi < LOW && len(x) < RUMBLE_DUR) {
      const covers = (y) => y.midi < LOW + 5 && len(y) > 2 * len(x) && x.amp < RUMBLE_SHARE * y.amp;
      if (chord.some(covers) || ringing(list, i, covers)) return false;
    }
    return true;
  });
  // Faint and on its own while other notes ring: a resonance, not a strike.
  out = out.filter((x, i, list) => {
    const soft = x.amp < faint || (x.midi < LOW + 5 && len(x) < BLIP_DUR && x.amp < BLIP);
    return !(soft && !partners(list, i).some((y) => y.amp >= faint) && ringing(list, i, () => true));
  });
  // The octave of a deep bass inside a full chord adds nothing to read.
  return out.filter((x, i, list) => {
    const chord = partners(list, i);
    return !(chord.length >= CHORD_SIZE - 1 && chord.some((y) => y.midi < DEEP && x.midi - y.midi === 12 && x.amp < 1.1 * y.amp && !chord.some((z) => z.midi < y.midi)));
  });
}
