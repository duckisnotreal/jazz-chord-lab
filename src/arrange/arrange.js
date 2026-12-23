// Clean piano arrangement: melody on top (right hand), the chord voicing
// under it, and the bass note in the left hand.
import { pc } from '../music/theory.js';
import { bassPc, withoutMelodyColour } from '../music/chords.js';
import { estimateKey, keyFromChords } from '../music/key.js';
import { keyAt, keyChanges, mainKey, spellChord } from '../music/key-changes.js';
import { smoothChords } from '../music/progression.js';
import { readChords } from '../music/read-chords.js';
import { suggestVoicings } from '../music/voicings.js';
import { estimateTempo } from '../analysis/tempo.js';
import { chooseTempo } from '../analysis/tempo-choice.js';
import { findBars } from '../analysis/bars.js';
import { holdBass, trackBeats } from '../analysis/beats.js';
import { onTheBeat } from '../analysis/offbeat.js';
import { makeSpans } from '../analysis/spans.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').Key} Key */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const DEFAULT_SPLIT = 60;
const BASS_MIN_AMP = 0.3;
const FALLBACK_BASS_FLOOR = 36; // chord root in octave 2
const EARLY = 0.06; // s, fingers of one chord land this far apart at most
const LEFT_HAND = 55; // G3
const COMP_FLOOR = 48; // from here up, a note struck with others over a lower bass is a chord note
const MELODY_MIN_DUR = 0.08;
const MELODY_HIGH = 96;
const PASSING_MAX_DUR = 0.25;
const ONSET_MERGE = 0.03; // notes starting this close together share an onset
const LEGATO = 0.15; // s, how long a melody note may ring into the next
const LEGATO_SHARE = 0.9; // and the next is about as loud
const AROUND = 4; // melody notes looked at on each side
const BLOCK_AROUND = 6; // top notes looked at on each side
const BLOCK_SHARE = 0.8; // this many struck in a chord: no melody of its own
const FAR_BELOW = 9; // semitones
const CHORD_REACH = 9; // semitones
const TENSIONS = [2, 5, 9]; // 9, 11, 13 above the root
const ALTERED = [1, 3, 6, 8]; // b9, #9 (the blue note), #11, b13: melody tones over a dominant
const MAX_VOICING = 4;
const BAR_SLACK = 0.1; // seconds a bar without bass may fall short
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

/** A left hand that starts on the root and then moves (stride, two-feel) is no inversion: G7, not G7/D. */
export function onItsRoot(chord, under, span) {
  if (chord.bass === null || !chord.symbol) return chord;
  const first = under.filter((x) => x.midi < LEFT_HAND && x.amp >= BASS_MIN_AMP && x.start < span.start + EARLY * 2).reduce((a, b) => (!a || b.midi < a.midi ? b : a), null);
  if (!first || pc(first.midi) !== chord.root) return chord;
  return { ...chord, bass: null, symbol: chord.symbol.replace(/\/[A-G][#b]?$/, '') };
}

/** Whether a note sounds for most of a chord: then it belongs to it, melody or not. */
export const holds = (x, s) => Math.min(x.end, s.end) - Math.max(x.start, s.start) > 0.6 * (s.end - s.start);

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
function withoutChordTops(line, all) {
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

/** Whether a note is the top of a chord struck with it: two or more others close under it. */
const isChordTop = (x, notes) =>
  notes.filter((y) => Math.abs(y.start - x.start) < ONSET_MERGE && y.midi < x.midi && x.midi - y.midi <= 12).length >= 2;

/**
 * The part of the top line that is a melody of its own. Where nearly every
 * top note is struck as part of a chord (block chords), it belongs to the harmony.
 * @param {Set<Note>} top
 * @param {Note[]} notes
 * @returns {Set<Note>}
 */
export function ownMelody(top, notes) {
  const line = [...top];
  // A top that moves while the left hand holds is a tune, also with chord notes under it.
  const inChord = line.map((x, i) => {
    const before = line[i - 1];
    const newBass = notes.some((y) => y.midi < LEFT_HAND && y.start < x.start + EARLY && y.start > (before?.start ?? -1) + EARLY);
    return (before?.midi === x.midi || newBass) && isChordTop(x, notes);
  });
  return new Set(line.filter((_, i) => {
    const near = inChord.slice(Math.max(0, i - BLOCK_AROUND), i + BLOCK_AROUND + 1);
    return near.filter(Boolean).length < BLOCK_SHARE * near.length;
  }));
}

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
 * held for the whole span (or strike).
 * @returns {Note}
 */
export function fallbackBass(span, chord) {
  return { start: span.start, end: span.end, midi: FALLBACK_BASS_FLOOR + (chord.bass ?? chord.root), amp: FILL_AMP };
}

/**
 * The voicing of one chord span. Each strike (slice) takes the chord tones
 * heard in `pool` strictly between its bass and its lowest melody note,
 * strongest first (at most 4). A held note keeps ringing until the chord ends
 * or the melody comes down to it. When the whole chord has fewer than 2 such
 * notes, chord tones still ringing from the chord before carry on, and only
 * then Rootless A (or the first suggestion) fills in under the melody.
 * @param {{start:number,end:number}} span
 * @param {import('../music/theory.js').ChordGuess} chord
 * @param {{start:number,end:number,bassMidi:number}[]} slices the span's strikes with the bass under each
 * @param {Note[]} melody the arrangement's melody line
 * @param {Note[]} pool notes free to use in this span
 * @param {Map<Note, Note>} [ringing] source notes of earlier chords and their voicing notes (extended in place)
 * @returns {{voicing: Note[], used: Map<Note, Note>}} the voicing notes, and the pool note each came from
 */
export function voiceChord(span, chord, slices, melody, pool, ringing = new Map()) {
  const used = new Map();
  const voicing = [];
  const upperOf = (slice) => Math.min(...melody.filter((m) => overlaps(m, slice)).map((m) => m.midi)); // Infinity without melody
  // A held note ends with the chord, or where the melody comes down to it after `from`.
  const endOf = (x, from) =>
    Math.min(x.end, span.end, ...melody.filter((m) => m.start >= from && m.midi <= x.midi).map((m) => m.start));
  for (const slice of slices) {
    const upper = upperOf(slice);
    const picked = pool
      .filter((x) => !used.has(x) && overlaps(x, slice) && x.midi > slice.bassMidi && x.midi < upper && chord.tones.includes(pc(x.midi)))
      .sort((a, b) => b.amp - a.amp)
      .slice(0, MAX_VOICING);
    for (const x of picked) {
      const part = { ...copy(x), start: Math.max(x.start, slice.start), end: endOf(x, slice.end) };
      used.set(x, part);
      voicing.push(part);
    }
  }
  const sounding = new Set(voicing.map((x) => x.midi));
  if (sounding.size < 2) {
    // Struck just before this chord's first beat and still held: the same notes, not new ones.
    const [first] = slices;
    for (const [x, part] of ringing) {
      const held = Math.min(x.end, span.end) - span.start >= (span.end - span.start) / 2;
      if (!held || x.midi <= first.bassMidi || x.midi >= upperOf(first) || !chord.tones.includes(pc(x.midi))) continue;
      part.end = Math.max(part.end, endOf(x, first.end));
      sounding.add(x.midi);
    }
  }
  if (sounding.size >= 2) return { voicing, used };

  const options = suggestVoicings(chord.symbol);
  const v = options.find((o) => o.name === 'Rootless A') ?? options[0];
  if (!v) return { voicing, used };
  for (const slice of slices) {
    const { bassMidi } = slice;
    const upper = upperOf(slice);
    let rh = v.rh;
    // Move the whole voicing down by octaves until it sits under the melody.
    while (Number.isFinite(upper) && Math.max(...rh) >= upper && Math.min(...rh) - 12 > bassMidi) {
      rh = rh.map((m) => m - 12);
    }
    const here = voicing.filter((x) => overlaps(x, slice));
    let count = here.length;
    for (const midi of rh) {
      if (count >= MAX_VOICING) break;
      if (midi > bassMidi && midi < upper && !here.some((x) => x.midi === midi)) {
        voicing.push({ start: slice.start, end: slice.end, midi, amp: FILL_AMP });
        count++;
      }
    }
  }
  return { voicing, used };
}

/**
 * A bass that moves to the fifth and back (two-feel, stride) does not change
 * the chord: Dm7 then Dm7/A is one Dm7. Nor does a beat of the same notes
 * with no bass of its own.
 */
function joinFifths(chords, notes, beat) {
  const out = [];
  const heardIn = (s) => s.naming ?? s.notes; // a line on its own has no naming notes
  for (const s of chords) {
    const prev = out.at(-1);
    if (prev && prev.chord.symbol !== '' && s.chord.symbol !== '') {
      const { root, tones } = prev.chord;
      const third = tones.find((p) => [3, 4].includes(pc(p - root)));
      const bass = bassPc(heardIn(s));
      const pcs = new Set(heardIn(s).filter((x) => x.amp >= BASS_MIN_AMP).map((x) => pc(x.midi)));
      const known = new Set([...tones, ...heardIn(prev).map((x) => pc(x.midi)), pc(root + 7)]);
      const struck = notes.filter((x) => x.start >= s.start - EARLY && x.start < s.end - EARLY);
      const short = struck.every((x) => x.start - s.start < beat - EARLY && x.midi >= COMP_FLOOR);
      if (short && pcs.size && [...pcs].every((p) => known.has(p))) {
        prev.end = s.end;
        prev.notes = [...prev.notes, ...s.notes];
        continue;
      }
      if (bass === pc(root + 7) && third !== undefined && pcs.has(third) && [...pcs].every((p) => known.has(p))) {
        prev.end = s.end;
        prev.notes = [...prev.notes, ...s.notes];
        continue;
      }
      if (prev.chord.symbol === s.chord.symbol && out.length && bass === bassPc(heardIn(prev))) {
        prev.end = s.end;
        prev.notes = [...prev.notes, ...s.notes];
        continue;
      }
    }
    out.push({ ...s });
  }
  return out.map(({ naming, ...s }) => s);
}

/** A chord in which nothing is struck is the one before it, still ringing. */
function onlyStruckChords(chords, notes) {
  const out = [];
  for (const s of chords) {
    const prev = out.at(-1);
    if (prev && s.chord.symbol !== '' && !notes.some((x) => x.start >= s.start - EARLY && x.start < s.end - EARLY)) {
      prev.end = s.end;
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

/**
 * Start each chord with its earliest finger, so no note of it falls a few
 * milliseconds inside the chord before.
 */
function startAtStrikes(chords, notes) {
  const out = chords.map((s) => ({ ...s }));
  for (let i = 1; i < out.length; i++) {
    const at = out[i].start;
    const first = Math.min(at, ...notes.filter((x) => x.start > at - EARLY && x.start < at).map((x) => x.start));
    if (first <= out[i - 1].start) continue;
    if (out[i - 1].end > first) out[i - 1].end = first;
    out[i].start = first;
  }
  return out;
}

/** Chords by rules: a span where the harmony holds, named from its notes. Used when there is no network. */
function ruleChords(notes, opts, beats, heardAll, heardTop, top) {
  const spans = makeSpans(heardAll, beats, { top: heardTop, topWeight: TOP_LINE_WEIGHT, hold: true });
  // The chords tell more about the key than the notes alone: name, then name again in that key.
  let key = estimateKey(heardAll);
  let chords = smoothChords(spans, key);
  const heard = keyFromChords(heardAll, chords);
  if (heard.tonic !== key.tonic || heard.mode !== key.mode) chords = smoothChords(spans, heard);
  key = heard;
  const within = (list, s) => list.filter((x) => overlaps(x, s)).map((x) => ({ ...x, start: Math.max(x.start, s.start), end: Math.min(x.end, s.end) }));
  chords = chords.map((s) => {
    const under = s.naming ? within(heardAll.filter((x) => !heardTop.has(x) || holds(x, s)), s) : [];
    return { ...s, notes: opts.heard ? within(notes, s) : s.notes, chord: onItsRoot(withoutMelodyColour(s.chord, under), under, s) };
  });
  // A tune on its own starts no chord: the one before goes on under it.
  const under = notes.filter((x) => !top.has(x));
  chords = startAtStrikes(joinFifths(onlyStruckChords(chords, under.length ? under : notes), notes, 60 / opts.bpm), notes);
  return { key, chords };
}

/**
 * Arrange notes for two hands.
 * @param {Note[]} notes
 * @param {{split?:number, bpm?:number, heard?:Note[], net?:any}} [opts] net = the chord network
 *   (createChordNet), heard = everything the
 *   model heard, before cleaning: faint chord notes still help to name chords
 * @returns {Arrangement}
 */
export function arrange(notes, opts = {}) {
  const split = opts.split ?? DEFAULT_SPLIT;
  const played = notes;
  let bpm;
  let beats;
  let read = null; // {key, chords} from the chord network
  if (opts.bpm) {
    bpm = opts.bpm;
    beats = trackBeats(notes, bpm);
  } else {
    ({ bpm, beats } = estimateTempo(notes));
    if (beats.length) beats = trackBeats(notes, bpm);
    if (opts.net && beats.length) {
      // The chords do not depend much on the tempo, and tell which one is right.
      read = readChords(notes, beats, opts.net);
      const better = chooseTempo(notes, bpm, read.chords.map((s) => s.start));
      if (better !== bpm) {
        bpm = better;
        beats = trackBeats(notes, bpm);
        read = null;
      }
    }
  }
  if (opts.net && beats.length) {
    read ??= readChords(notes, beats, opts.net);
    const better = onTheBeat(beats, read.chords, notes);
    if (better !== beats) {
      beats = better;
      read = readChords(notes, beats, opts.net);
    }
  }
  notes = holdBass(notes, beats);
  const top = topLine(notes, split);
  // The chords are named from all that was heard, also what is not written.
  // Nothing after the last written note, though: that is only ringing.
  const last = Math.max(0, ...notes.map((x) => x.end));
  const firstNote = Math.min(...notes.map((x) => x.start));
  const inside = (opts.heard ?? []).filter((x) => x.start < last && x.start > firstNote - EARLY).map((x) => ({ ...x, end: Math.min(x.end, last) }));
  const heardAll = inside.length ? holdBass(inside, beats) : notes;
  const heardTop = ownMelody(inside.length ? topLine(heardAll, split) : top, heardAll);
  let key;
  let chords;
  if (read) {
    key = read.key;
    chords = startAtStrikes(read.chords, notes);
  } else ({ key, chords } = ruleChords(notes, { ...opts, bpm }, beats, heardAll, heardTop, top));
  if (!chords.length) return { bpm, beats, key, chords, melody: [], voicing: [], bass: [], split };
  const keys = keyChanges(notes, chords, key, { bpm });
  if (keys.length > 1) {
    chords = chords.map((s) => ({ ...s, chord: spellChord(s.chord, keyAt({ key, keys }, s.start)) }));
    key = mainKey(keys, chords.at(-1).end);
  }

  const { melody, sources: melodySources } = buildMelody(notes, chords, key, split);
  const bass = [];
  const voicing = [];
  const usedBass = new Set();
  const usedVoicing = new Map(); // source note -> its voicing note

  const bar = (4 * 60) / bpm;
  for (const c of chords) {
    const { chord } = c;
    if (chord.symbol === '') continue;
    const heard = notes.filter((x) => overlaps(x, c) && !melodySources.has(x) && !usedVoicing.has(x));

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
    // The chord's own bass is written when none is heard in the whole span, or
    // for a bar or more of it (not per strike: a short bass leaves a rest).
    for (let i = 0; i < slices.length; i++) {
      if (slices[i].pick) continue;
      let j = i;
      while (j + 1 < slices.length && !slices[j + 1].pick) j++;
      const run = slices.slice(i, j + 1);
      const silent = run.at(-1).end - Math.max(run[0].start, slices[i - 1]?.pick.end ?? c.start);
      if (run.length === slices.length || silent >= bar - BAR_SLACK) bass.push(...run.map((s) => fallbackBass(s, chord)));
      i = j;
    }
    let bassMidi = fallbackBass(c, chord).midi;
    for (const s of slices) {
      if (s.pick) bassMidi = s.pick.midi;
      s.bassMidi = bassMidi;
    }

    const { voicing: parts, used } = voiceChord(c, chord, slices, melody, heard.filter((x) => !usedBass.has(x)), usedVoicing);
    for (const [x, part] of used) usedVoicing.set(x, part);
    voicing.push(...parts);
  }

  voicing.sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { bpm, ...findBars(beats, bpm, { chords, bass, melody, notes: played }), key, keys, chords, melody, voicing, bass, split };
}
