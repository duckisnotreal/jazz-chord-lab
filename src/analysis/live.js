// The chord sounding now, from a short window of freshly detected notes.
import { makeSpans } from './spans.js';
import { smoothChords } from '../music/progression.js';
import { withoutMelodyColour } from '../music/chords.js';
import { holds, onItsRoot, topLine, TOP_LINE_WEIGHT } from '../arrange/arrange.js';

/** @typedef {import('../music/theory.js').Note} Note */

const STEP = 0.5; // s between span bounds while nothing changes
const MIN_STEP = 0.25; // s, chord onsets closer than this share a bound
const ONSET_MERGE = 0.03;
const LIVE = { unit: 0.45, odd: 0, maxBeats: 16 }; // no beat is known: every bound is as good

/** Span bounds: every onset of 2 or more notes under the melody, and 0.5 s steps between them. */
function bounds(under, start, end) {
  const starts = under.map((x) => x.start).filter((t) => t >= start).sort((a, b) => a - b);
  const out = [start];
  const add = (t) => {
    while (t - out.at(-1) >= STEP + MIN_STEP) out.push(out.at(-1) + STEP);
    if (t - out.at(-1) >= MIN_STEP) out.push(t);
  };
  for (let i = 0; i < starts.length; ) {
    let j = i;
    while (j < starts.length && starts[j] - starts[i] < ONSET_MERGE) j++;
    if (j - i >= 2) add(starts[i]);
    i = j;
  }
  add(end);
  return out.filter((t) => t < end);
}

/**
 * The newest chord of a live window. Each chord is named from its own notes only, so a change inside the window does not blend two chords.
 * @param {Note[]} notes
 * @param {import('../music/theory.js').Key} [key]
 * @param {number} [split] lowest MIDI note of the melody range
 * @returns {import('../music/theory.js').ChordSpan|null} the newest span, or null with no notes
 */
export function currentChord(notes, key, split) {
  if (!notes.length) return null;
  const top = topLine(notes, split);
  const start = Math.min(...notes.map((x) => x.start));
  const end = Math.max(...notes.map((x) => x.end));
  const beats = bounds(notes.filter((x) => !top.has(x)), start, end);
  const spans = makeSpans(notes, beats, { top, topWeight: TOP_LINE_WEIGHT, hold: true, tune: LIVE });
  const last = smoothChords(spans, key).at(-1);
  if (!last) return null;
  const under = notes.filter((x) => (!top.has(x) || holds(x, last)) && x.end > last.start && x.start < last.end).map((x) => ({ ...x, start: Math.max(x.start, last.start), end: Math.min(x.end, last.end) }));
  return { ...last, chord: onItsRoot(withoutMelodyColour(last.chord, under), under, last) };
}
