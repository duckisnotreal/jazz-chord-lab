// The chord sounding now, from a short window of freshly detected notes.
import { makeSpans } from './spans.js';
import { smoothChords } from '../music/progression.js';
import { withoutMelodyColour } from '../music/chords.js';
import { holds, onItsRoot, TOP_LINE_WEIGHT } from '../arrange/arrange.js';
import { topLine } from '../arrange/outline.js';

/** @typedef {import('../music/theory.js').Note} Note */

const STEP = 0.5; // s between span bounds while nothing changes
const MIN_STEP = 0.25; // s, chord onsets closer than this share a bound
const ONSET_MERGE = 0.03;
const BASS_TOP = 50;
const BASS_MIN_AMP = 0.3;
const SEAM = 0.1; // s, notes this close to the start of a window may have begun before it
const LIVE = { unit: 0.45, odd: 0, maxBeats: 16, change: 1 }; // no beat is known: every bound is as good

/** Span bounds: every onset of 2 or more notes under the melody or of a bass note, and 0.5 s steps between them. */
function bounds(under, start, end) {
  const struck = under.filter((x) => x.start >= start).sort((a, b) => a.start - b.start);
  const starts = struck.map((x) => x.start);
  const out = [start];
  const add = (t) => {
    while (t - out.at(-1) >= STEP + MIN_STEP) out.push(out.at(-1) + STEP);
    if (t - out.at(-1) >= MIN_STEP) out.push(t);
  };
  for (let i = 0; i < starts.length; ) {
    let j = i;
    while (j < starts.length && starts[j] - starts[i] < ONSET_MERGE) j++;
    const bass = struck.slice(i, j).some((x) => x.midi < BASS_TOP && x.amp >= BASS_MIN_AMP);
    // A chord starts at its bass, even right after another onset.
    if (bass && out.length > 1 && starts[i] - out.at(-1) < MIN_STEP) out[out.length - 1] = starts[i];
    else if (bass || j - i >= 2) add(starts[i]);
    i = j;
  }
  add(end);
  return out.filter((t) => t < end);
}

/**
 * A window's notes with those remembered from just before it. A note that
 * was already sounding when the window opened is one note, not two.
 * @param {Note[]} remembered notes of earlier windows
 * @param {Note[]} fresh notes of this window
 * @param {number} start when the window opens
 * @param {number} from how far back to remember
 * @returns {Note[]} new notes; the inputs are not changed
 */
export function withMemory(remembered, fresh, start, from) {
  const out = remembered
    .filter((x) => x.end > from && x.start < start + SEAM)
    .map((x) => ({ ...x, start: Math.max(x.start, from) }));
  for (const x of fresh) {
    const before = x.start < start + SEAM ? out.find((y) => y.midi === x.midi && y.end > start - SEAM) : null;
    if (before) before.end = Math.max(before.end, x.end);
    else out.push({ ...x });
  }
  return out;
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
