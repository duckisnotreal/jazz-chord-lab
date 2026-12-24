// The outline of a song: its tune and its bass, one note at a time, each in
// harmony with the chord. This is what the barlines are found from (the network
// in bar-net.js learned from it). It is not what the sheet shows: see parts.js.
import { pc } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Note} Note */

export const DEFAULT_SPLIT = 60;
const BASS_MIN_AMP = 0.3;
const FALLBACK_BASS_FLOOR = 36; // chord root in octave 2
const COMP_FLOOR = 48; // from here up, a note struck with others over a lower bass is a chord note
const MELODY_MIN_DUR = 0.08;
const MELODY_HIGH = 96;
const PASSING_MAX_DUR = 0.25;
const ONSET_MERGE = 0.03; // notes starting this close together share an onset
const LEGATO = 0.15; // s, how long a melody note may ring into the next
const LEGATO_SHARE = 0.9; // and the next is about as loud
const AROUND = 4; // melody notes looked at on each side
const FAR_BELOW = 9; // semitones
const CHORD_REACH = 9; // semitones
const TENSIONS = [2, 5, 9]; // 9, 11, 13 above the root
const ALTERED = [1, 3, 6, 8]; // b9, #9 (the blue note), #11, b13: melody tones over a dominant
const BAR_SLACK = 0.1; // seconds a bar without bass may fall short
const MIN_SLICE = 0.1; // seconds between two strikes of a chord
const FILL_AMP = 0.5;

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const NATURAL_MINOR = [0, 2, 3, 5, 7, 8, 10];

const inKey = (midi, key) => (key.mode === 'minor' ? NATURAL_MINOR : MAJOR_SCALE).includes(pc(midi - key.tonic));
const copy = (x) => ({ start: x.start, end: x.end, midi: x.midi, amp: x.amp });
const overlaps = (x, s) => Math.min(x.end, s.end) > Math.max(x.start, s.start);

/** The span a time falls in (the last span for times at or after its end). */
function spanAt(spans, t) {
  return spans.find((s) => t >= s.start && t < s.end) ?? (t >= spans.at(-1).end ? spans.at(-1) : spans[0]);
}

/**
 * Skyline: at each onset the highest note, unless a higher melody note is
 * still sounding. Returns the source notes of the line, in time order.
 * @param {Note[]} notes the melody's range
 * @param {Note[]} all every note, to tell chord tops from melody
 */
function skyline(notes, all) {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const line = [];
  for (let i = 0; i < sorted.length; ) {
    // An onset group: notes starting within ONSET_MERGE of the group's first note.
    let j = i;
    let top = sorted[i];
    while (j < sorted.length && sorted[j].start - sorted[i].start < ONSET_MERGE) {
      if (sorted[j].midi > top.midi) top = sorted[j];
      j++;
    }
    i = j;
    const prev = line.at(-1);
    if (prev && prev.end > top.start + ONSET_MERGE && prev.midi > top.midi) {
      // A legato player lets go of a note just after the next one: still the melody.
      const over = prev.end - top.start;
      if (over > LEGATO || over > (top.end - top.start) / 3 || top.amp < LEGATO_SHARE * prev.amp) continue;
    }
    line.push(top);
  }
  return withoutChordTops(line, all);
}

/**
 * Where the melody rests, the top of an accompanying chord is not the melody:
 * a note struck with others right under it, far below the line around it.
 */
export function withoutChordTops(line, all) {
  return line.filter((x, i) => {
    const around = line.slice(Math.max(0, i - AROUND), i + AROUND + 1).map((m) => m.midi).sort((a, b) => a - b);
    // The upper quarter: with busy chords, chord tops can be half of the line.
    if (around[Math.floor(around.length * 0.75)] - x.midi < FAR_BELOW) return true;
    return !all.some((y) => y !== x && Math.abs(y.start - x.start) < ONSET_MERGE && x.midi > y.midi && x.midi - y.midi <= CHORD_REACH);
  });
}

const isStep = (a, b) => {
  const d = Math.abs(a - b);
  return d === 1 || d === 2;
};

const melodyPool = (notes, split) =>
  notes.filter((x) => x.midi >= split && x.midi <= MELODY_HIGH && x.end - x.start >= MELODY_MIN_DUR);

/** The top line before chords are known: the skyline of the melody range. */
export const topLine = (notes, split = DEFAULT_SPLIT) => new Set(skyline(melodyPool(notes, split), notes));

/**
 * Melody: one line in key, a chord tone or tension, or a passing tone.
 * Range: from the split (default 60) up to MIDI 96.
 */
function buildMelody(notes, spans, key, split) {
  const pool = melodyPool(notes, split);
  const removed = new Set();
  let line = [];
  for (;;) {
    line = skyline(pool.filter((x) => !removed.has(x)), notes);
    const bad = line.filter((x, i) => {
      if (inKey(x.midi, key)) return false;
      const { chord } = spanAt(spans, x.start);
      if (chord.symbol !== '') {
        const dominant = chord.tones.includes(pc(chord.root + 4)) && chord.tones.includes(pc(chord.root + 10));
        const tensions = dominant ? [...TENSIONS, ...ALTERED] : TENSIONS;
        const fits = [...chord.tones, ...tensions.map((t) => pc(chord.root + t))];
        if (fits.includes(pc(x.midi))) return false;
      }
      const prev = line[i - 1];
      const next = line[i + 1];
      const passing =
        x.end - x.start <= PASSING_MAX_DUR &&
        prev && next &&
        inKey(prev.midi, key) && inKey(next.midi, key) &&
        isStep(prev.midi, x.midi) && isStep(next.midi, x.midi);
      return !passing;
    });
    if (!bad.length) break;
    for (const x of bad) removed.add(x);
  }
  const melody = line.map(copy);
  for (let i = 0; i + 1 < melody.length; i++) melody[i].end = Math.min(melody[i].end, melody[i + 1].start);
  return { melody, sources: new Set(line) };
}

/**
 * A chord span cut wherever the chord is struck again (two or more notes under
 * the top line starting together), so each strike gets its own bass and voicing.
 * @param {{start:number,end:number}} span
 * @param {Note[]} notes all source notes
 * @param {Set<Note>} top their top line
 * @returns {{start:number,end:number}[]}
 */
function strikeSlices(span, notes, top) {
  const under = notes
    .filter((x) => !top.has(x) && x.start > span.start && x.start < span.end - MIN_SLICE)
    .sort((a, b) => a.start - b.start);
  const cuts = [span.start];
  for (let i = 0; i < under.length; ) {
    let j = i;
    while (j < under.length && under[j].start - under[i].start < ONSET_MERGE) j++;
    if (j - i >= 2 && under[i].start - cuts.at(-1) > MIN_SLICE) cuts.push(under[i].start);
    i = j;
  }
  return cuts.map((start, i) => ({ start, end: cuts[i + 1] ?? span.end }));
}

/**
 * The bass written when none is heard: the chord's bass (or root) in octave 2,
 * held for the whole span (or strike).
 * @returns {Note}
 */
function fallbackBass(span, chord) {
  return { start: span.start, end: span.end, midi: FALLBACK_BASS_FLOOR + (chord.bass ?? chord.root), amp: FILL_AMP };
}

/**
 * @param {Note[]} notes
 * @param {import('../music/theory.js').ChordSpan[]} chords
 * @param {import('../music/theory.js').Key} key
 * @param {number} split
 * @param {number} bpm
 * @returns {{melody:Note[], bass:Note[]}}
 */
export function outline(notes, chords, key, split, bpm) {
  const top = topLine(notes, split);
  const { melody, sources } = buildMelody(notes, chords, key, split);
  const bass = [];
  const usedBass = new Set();
  const inHarmony = new Set(); // chord notes held over from an earlier chord are no bass of the next
  const bar = (4 * 60) / bpm;
  for (const c of chords) {
    const { chord } = c;
    if (chord.symbol === '') continue;
    const heard = notes.filter((x) => overlaps(x, c) && !sources.has(x) && !inHarmony.has(x));

    // Bass of each strike: the lowest strong note below the split. The first
    // strike prefers notes that start in it; later ones also keep a bass that
    // is still held, so a restruck chord does not take over from it.
    let lastBass = null;
    const slices = strikeSlices(c, notes, top).map((s, i) => {
      const low = heard.filter((x) => overlaps(x, s) && x.amp >= BASS_MIN_AMP && x.midi < split);
      const chordNote = (x) =>
        i > 0 && lastBass !== null && x.midi >= COMP_FLOOR && x.midi > lastBass + 7 && heard.some((y) => y !== x && Math.abs(y.start - x.start) < ONSET_MERGE);
      const starting = low.filter((x) => x.start >= s.start && !chordNote(x));
      const held = i > 0 ? low.filter((x) => usedBass.has(x) && x.end >= (s.start + s.end) / 2) : [];
      const from = i > 0 || starting.length ? [...starting, ...held] : low;
      const pick = from.reduce((a, b) => (a === null || b.midi < a.midi ? b : a), null);
      if (pick && !usedBass.has(pick)) {
        usedBass.add(pick);
        bass.push(copy(pick));
      }
      if (pick) lastBass = pick.midi;
      return { ...s, pick };
    });
    // The chord's own bass stands in when none is heard in the whole span, or for a bar or more of it.
    for (let i = 0; i < slices.length; i++) {
      if (slices[i].pick) continue;
      let j = i;
      while (j + 1 < slices.length && !slices[j + 1].pick) j++;
      const run = slices.slice(i, j + 1);
      const silent = run.at(-1).end - Math.max(run[0].start, slices[i - 1]?.pick.end ?? c.start);
      if (run.length === slices.length || silent >= bar - BAR_SLACK) bass.push(...run.map((s) => fallbackBass(s, chord)));
      i = j;
    }
    for (const x of heard) if (!usedBass.has(x) && chord.tones.includes(pc(x.midi))) inHarmony.add(x);
  }
  return { melody, bass };
}
