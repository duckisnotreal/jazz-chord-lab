// Clean piano arrangement: melody on top (right hand), the chord voicing
// under it, and the bass note in the left hand.
import { pc } from '../music/theory.js';
import { estimateKey } from '../music/key.js';
import { smoothChords } from '../music/progression.js';
import { suggestVoicings } from '../music/voicings.js';
import { estimateTempo } from '../analysis/tempo.js';
import { makeSpans } from '../analysis/spans.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').Key} Key */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const DEFAULT_SPLIT = 60;
const BASS_MIN_AMP = 0.3;
const FALLBACK_BASS_FLOOR = 36; // chord root in octave 2
const MELODY_MIN_DUR = 0.08;
const MELODY_HIGH = 96;
const PASSING_MAX_DUR = 0.25;
const ONSET_MERGE = 0.03; // notes starting this close together share an onset
const TENSIONS = [2, 5, 9]; // 9, 11, 13 above the root
const ALTERED = [1, 3, 6, 8]; // b9, #9 (the blue note), #11, b13: melody tones over a dominant
const MAX_VOICING = 4;
const MIN_SLICE = 0.1; // seconds between two strikes of a chord
const FILL_AMP = 0.5;
// The top line weighs this much (amp factor) when chords are named, so a
// melody moving over a held chord does not rename it.
export const TOP_LINE_WEIGHT = 0.3;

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
 */
function skyline(notes) {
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
    if (prev && prev.end > top.start + ONSET_MERGE && prev.midi > top.midi) continue;
    line.push(top);
  }
  return line;
}

const isStep = (a, b) => {
  const d = Math.abs(a - b);
  return d === 1 || d === 2;
};

const melodyPool = (notes, split) =>
  notes.filter((x) => x.midi >= split && x.midi <= MELODY_HIGH && x.end - x.start >= MELODY_MIN_DUR);

/** The top line before chords are known: the skyline of the melody range. */
export const topLine = (notes, split = DEFAULT_SPLIT) => new Set(skyline(melodyPool(notes, split)));

/**
 * Melody: one line in key, a chord tone or tension, or a passing tone.
 * Range: from the split (default 60) up to MIDI 96.
 */
function buildMelody(notes, spans, key, split) {
  const pool = melodyPool(notes, split);
  const removed = new Set();
  let line = [];
  for (;;) {
    line = skyline(pool.filter((x) => !removed.has(x)));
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
export function strikeSlices(span, notes, top) {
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
 * held for the whole span.
 * @returns {Note}
 */
export function fallbackBass(span, chord) {
  return { start: span.start, end: span.end, midi: FALLBACK_BASS_FLOOR + (chord.bass ?? chord.root), amp: FILL_AMP };
}

/**
 * The voicing of one chord span: chord tones heard in `pool` strictly between
 * the bass and the lowest melody note, strongest first (at most 4), clipped
 * to the span. With fewer than 2, Rootless A (or the first suggestion) fills
 * in under the melody.
 * @param {{start:number,end:number}} span
 * @param {import('../music/theory.js').ChordGuess} chord
 * @param {number} bassMidi
 * @param {Note[]} melody the arrangement's melody line
 * @param {Note[]} pool notes free to use in this span
 * @returns {{voicing: Note[], used: Note[]}} the voicing notes and the pool notes they came from
 */
export function voiceSpan(span, chord, bassMidi, melody, pool) {
  const tops = melody.filter((m) => overlaps(m, span)).map((m) => m.midi);
  const upper = tops.length ? Math.min(...tops) : Infinity;
  const used = pool
    .filter((x) => overlaps(x, span) && x.midi > bassMidi && x.midi < upper && chord.tones.includes(pc(x.midi)))
    .sort((a, b) => b.amp - a.amp)
    .slice(0, MAX_VOICING);
  // Clipped to the span: a held note belongs to this span's voicing only.
  const parts = used.map((x) => ({ ...copy(x), start: Math.max(x.start, span.start), end: Math.min(x.end, span.end) }));

  if (parts.length < 2) {
    const options = suggestVoicings(chord.symbol);
    const v = options.find((o) => o.name === 'Rootless A') ?? options[0];
    if (v) {
      let rh = v.rh;
      // Move the whole voicing down by octaves until it sits under the melody.
      while (Number.isFinite(upper) && Math.max(...rh) >= upper && Math.min(...rh) - 12 > bassMidi) {
        rh = rh.map((m) => m - 12);
      }
      for (const midi of rh) {
        if (parts.length >= MAX_VOICING) break;
        if (midi > bassMidi && midi < upper && !parts.some((p) => p.midi === midi)) {
          parts.push({ start: span.start, end: span.end, midi, amp: FILL_AMP });
        }
      }
    }
  }
  return { voicing: parts, used };
}

/**
 * Arrange notes for two hands.
 * @param {Note[]} notes
 * @param {{split?:number, bpm?:number}} [opts]
 * @returns {Arrangement}
 */
export function arrange(notes, opts = {}) {
  const split = opts.split ?? DEFAULT_SPLIT;
  let bpm;
  let beats;
  if (opts.bpm) {
    bpm = opts.bpm;
    beats = [];
    if (notes.length) {
      const first = Math.min(...notes.map((x) => x.start));
      const last = Math.max(...notes.map((x) => x.end));
      for (let t = first; t < last; t += 60 / bpm) beats.push(t);
    }
  } else {
    ({ bpm, beats } = estimateTempo(notes));
  }
  const key = estimateKey(notes);
  const top = topLine(notes, split);
  const chords = smoothChords(makeSpans(notes, beats, { top, topWeight: TOP_LINE_WEIGHT }), key);
  if (!chords.length) return { bpm, beats, key, chords, melody: [], voicing: [], bass: [], split };

  const { melody, sources: melodySources } = buildMelody(notes, chords, key, split);
  const bass = [];
  const voicing = [];
  const usedBass = new Set();
  const usedVoicing = new Set();

  const slices = chords
    .filter((c) => c.chord.symbol !== '')
    .flatMap((c) => strikeSlices(c, notes, top).map((s) => ({ ...s, chord: c.chord })));
  for (const s of slices) {
    const { chord } = s;
    const here = notes.filter((x) => overlaps(x, s) && !melodySources.has(x));

    // Bass: the lowest strong note below the split, preferring notes that start here.
    const low = here.filter((x) => x.amp >= BASS_MIN_AMP && x.midi < split && !usedVoicing.has(x));
    const starting = low.filter((x) => x.start >= s.start);
    const pick = (starting.length ? starting : low).reduce((a, b) => (a === null || b.midi < a.midi ? b : a), null);
    let bassMidi;
    if (pick) {
      bassMidi = pick.midi;
      if (!usedBass.has(pick)) {
        usedBass.add(pick);
        bass.push(copy(pick));
      }
    } else {
      const fill = fallbackBass(s, chord);
      bassMidi = fill.midi;
      bass.push(fill);
    }

    const pool = here.filter((x) => !usedBass.has(x) && !usedVoicing.has(x));
    const { voicing: parts, used } = voiceSpan(s, chord, bassMidi, melody, pool);
    for (const x of used) usedVoicing.add(x);
    voicing.push(...parts);
  }

  voicing.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { bpm, beats, key, chords, melody, voicing, bass, split };
}
