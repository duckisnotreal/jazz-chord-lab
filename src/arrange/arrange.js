// Clean piano arrangement: melody on top (right hand), the chord voicing
// under it, and the bass note in the left hand.
import { pc } from '../music/theory.js';
import { bassPc, withoutMelodyColour } from '../music/chords.js';
import { estimateKey, keyFromChords } from '../music/key.js';
import { keyAt, keyChanges, mainKey, spellChord } from '../music/key-changes.js';
import { smoothChords } from '../music/progression.js';
import { readChords } from '../music/read-chords.js';
import { estimateTempo } from '../analysis/tempo.js';
import { chooseTempo, weighTempos } from '../analysis/tempo-choice.js';
import { findBars } from '../analysis/bars.js';
import { barsSaid, clickRows, hearBeats, settleTempo } from '../analysis/beat-net.js';
import { clickOf } from '../analysis/click.js';
import { snareOf, strokes } from '../analysis/drums.js';
import { atTempo, clearBeats, strikesOf } from '../analysis/clear-beat.js';
import { holdBass, trackBeats } from '../analysis/beats.js';
import { onTime } from '../analysis/laid-back.js';
import { onTheBeat } from '../analysis/offbeat.js';
import { makeSpans } from '../analysis/spans.js';
import { DEFAULT_SPLIT, outline, topLine } from './outline.js';
import { parts } from './parts.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').Key} Key */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */
/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const BASS_MIN_AMP = 0.3;
const EARLY = 0.06; // s, fingers of one chord land this far apart at most
const NEVER = -12; // log odds that a bar begins on beat 2 or 4
const SAME_BEAT = 0.1; // s
const LEFT_HAND = 55; // G3
const COMP_FLOOR = 48; // from here up, a note struck with others over a lower bass is a chord note
const ONSET_MERGE = 0.03; // notes starting this close together share an onset
const BLOCK_AROUND = 6; // top notes looked at on each side
const BLOCK_SHARE = 0.8; // this many struck in a chord: no melody of its own
// The top line weighs this much (amp factor) when chords are named, so a
// melody moving over a held chord does not rename it.
export const TOP_LINE_WEIGHT = 0.3;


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
 * @param {{split?:number, bpm?:number, heard?:Note[], net?:any, beatNet?:any, handsNet?:any, others?:Note[][], given?:{beats:number[], bar:any, bpm:number}, sound?:{pcm:Float32Array, sr:number}, snare?:{first:number, every:number}}} [opts] net = the
 *   chord network (createChordNet), beatNet = the beat network (createBeatNet), handsNet = the one for the hands (createHandsNet), heard = everything the model heard,
 *   before cleaning: faint chord notes still help to name chords, others = the same music as another ear heard it: a
 *   second opinion for the chords, given = the beat that somebody tapped, see tapped.js, sound = the recording: drums in it
 *   tell where the beat is, snare = what they said the last time
 * @returns {Arrangement}
 */
export function arrange(notes, opts = {}) {
  const split = opts.split ?? DEFAULT_SPLIT;
  const played = notes;
  let bpm;
  let beats;
  let read = null; // from the chord network
  const steady = onTime(notes); // a tune behind the beat hides where the beat is
  const hear = (at, part) => (opts.beatNet ? hearBeats(steady, opts.beatNet, { bpm: at, of: played, part }) : null);
  const look = (at) => readChords(notes, at, opts.net, opts.others, { quick: true }); // enough to choose the tempo
  const { given } = opts; // somebody tapped along
  const free = given ? null : hear(opts.bpm);
  // A recording made to a click, and perhaps a drummer who keeps the beat in it.
  const click = free && clickOf(strikesOf(notes).times);
  const snare = click ? opts.snare ?? (opts.sound ? snareOf(strokes(opts.sound.pcm, opts.sound.sr), click, notes) : null) : null;
  const rows = click ? clickRows(steady, opts.beatNet, click, { of: played, snare }) : [];
  const drummed = snare && rows.length ? rows.reduce((a, b) => (b.fit > a.fit ? b : a)) : null;
  const typed = opts.bpm && atTempo(rows, opts.bpm);
  const clear = drummed || typed
    ? { heard: typed || drummed, at: (at) => atTempo(rows, at), doubt: false }
    : free && !opts.bpm ? clearBeats(free, steady, hear, rows) : { heard: free, at: hear, doubt: false };
  const heardBeats = clear.heard;
  if (given) ({ bpm, beats } = given);
  else if (heardBeats) {
    ({ bpm, beats } = heardBeats);
    if (opts.net && !opts.bpm) {
      read = look(beats);
      const starts = read.chords.map((s) => s.start);
      if (starts.length > 2) ({ bpm, beats } = settleTempo(heardBeats, weighTempos(steady, bpm, starts), clear.at));
      if (beats !== heardBeats.beats) read = null;
    }
    bpm = opts.bpm ?? bpm;
  } else if (opts.bpm) {
    bpm = opts.bpm;
    beats = trackBeats(steady, bpm);
  } else {
    ({ bpm, beats } = estimateTempo(steady));
    if (beats.length) beats = trackBeats(steady, bpm);
    if (opts.net && beats.length) {
      // The chords do not depend much on the tempo, and tell which one is right.
      read = look(beats);
      const better = chooseTempo(steady, bpm, read.chords.map((s) => s.start));
      if (better !== bpm) {
        bpm = better;
        beats = trackBeats(steady, bpm);
        read = null;
      }
    }
  }
  if (opts.net && beats.length) {
    read ??= look(beats);
    const better = heardBeats || given ? beats : onTheBeat(beats, read.chords, steady);
    read = readChords(notes, better, opts.net, opts.others, { usual: better === beats ? read.usual : undefined });
    beats = better;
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

  const { melody, voicing, bass } = parts(steady, split, opts.handsNet);
  const said = heardBeats ? barsSaid(played) : null;
  const onSnare = (t) => Math.abs(t - snare.first - snare.every * Math.round((t - snare.first) / snare.every)) < SAME_BEAT; // beat 2 or 4
  const bars = given ? { beats, bar: given.bar } : findBars(beats, bpm, { chords, ...outline(notes, chords, key, split, bpm), notes: played }, drummed && !given ? (t) => (onSnare(t) ? NEVER : said(t)) : said);
  if (read) {
    // Now that the bars are known: which chord begins a little before beat 1, or late?
    const again = readChords(played, beats, opts.net, opts.others, { usual: read.usual, known: read.heard, bars });
    chords = startAtStrikes(again.chords, notes);
    if (keys.length > 1 || again.key.tonic !== key.tonic || again.key.mode !== key.mode) chords = chords.map((s) => ({ ...s, chord: spellChord(s.chord, keyAt({ key, keys }, s.start)) }));
  }
  return { bpm, ...bars, key, keys, chords, melody, voicing, bass, split, followed: Boolean(heardBeats || given), doubt: clear.doubt, ...(snare ? { snare: { first: snare.first, every: snare.every } } : {}) };
}
