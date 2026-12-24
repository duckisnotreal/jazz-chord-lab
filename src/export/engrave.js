// Turn an arrangement into clean notation: which beat and bar each note falls
// on, one rhythm per hand where possible, and rests only where the player
// really stops. 12 divisions per quarter, in 4/4 or, for a waltz, 3/4.

import { barlines } from '../analysis/bars.js';
import { DIVISIONS, beatClock, beatTime, offbeat, snapper } from '../analysis/rhythm.js';
import { keyAt } from '../music/key-changes.js';
import { handVoices, toEvents } from './hand-voices.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('./hand-voices.js').Event} Event */

export { DIVISIONS };
export const MEASURE = 4 * DIVISIONS; // a bar of 4/4
const HALF = 2 * DIVISIONS;

const SAME_STRIKE = 0.035; // s, notes this close are one chord
const ROLL = 0.07; // s, the fingers of a rolled chord follow each other faster than this
const ROLL_STEP = 3; // semitones between them on average; a run goes in smaller steps
const HELD = 0.12; // s

/** Notes grouped into strikes, in time order: what one hand plays at once. */
function strikes(notes, clock) {
  const out = [];
  for (const x of [...notes].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && x.start - last.t < SAME_STRIKE) last.notes.push(x);
    else out.push({ t: x.start, pos: clock(x.start), notes: [x] });
  }
  return unrolled(out);
}

/** A rolled chord, one held note after the other from the bottom up, is one strike. */
function unrolled(list) {
  const out = [];
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    const goesOn = () => {
      const [was, now] = [list[j - 1], list[j]];
      return now && now.t - was.t < ROLL && Math.min(...now.notes.map((x) => x.midi)) > Math.max(...was.notes.map((x) => x.midi));
    };
    while (goesOn()) j++;
    const notes = list.slice(i, j).flatMap((s) => s.notes);
    const ms = notes.map((x) => x.midi);
    const chord = j - i > 1 && Math.max(...ms) - Math.min(...ms) >= ROLL_STEP * (notes.length - 1) && notes.every((x) => x.end > list[j - 1].t + HELD);
    if (chord) out.push({ ...list[i], notes });
    else out.push(...list.slice(i, j));
    i = j;
  }
  return out;
}

/**
 * The arrangement as written music. Voices: 1 = melody and 2 = chords in the
 * right hand, 5 = bass and 6 = chords in the left hand. Voices 2 and 6 are
 * only used where the hand really plays two rhythms at once.
 * @param {Arrangement} arr
 * @returns {{voices:Record<1|2|5|6, Event[]>, chords:{div:number, span:import('../music/theory.js').ChordSpan}[], tune:Event[], measures:number, measure:number, swing:boolean, seconds:(div:number)=>number}} measure = divisions in a bar;
 *   tune = the melody alone; seconds = when a written position was played in the recording
 */
export function engrave(arr) {
  const all = [...arr.melody, ...arr.voicing, ...arr.bass];
  const named = arr.chords.filter((s) => s.chord.symbol !== '');
  const starts = [...all, ...named].map((x) => x.start);
  if (!starts.length) return { keys: [{ div: 0, key: arr.key ?? { tonic: 0, mode: 'major' } }], voices: { 1: [], 2: [], 5: [], 6: [] }, tune: [], chords: [], measures: 1, measure: MEASURE, swing: false, seconds: () => 0 };
  const clock = beatClock(arr.beats, arr.bpm || 120, Math.min(...starts));

  const isLead = new Set([...arr.melody, ...arr.bass]);
  const played = (hand) => arr.voicing.filter((x) => (x.hand ?? (x.midi < arr.split ? 'L' : 'R')) === hand);
  const groups = { right: strikes([...arr.melody, ...played('R')], clock), left: strikes([...arr.bass, ...played('L')], clock) };
  // What both hands strike together shares one position.
  const lined = Object.values(groups).flat().sort((a, b) => a.t - b.t);
  let lead = null;
  for (const g of lined) {
    if (lead && g.t - lead.t < SAME_STRIKE) g.pos = lead.pos;
    else lead = g;
  }
  const positions = lined.map((g) => g.pos);
  const off = offbeat([...new Set(positions)]); // a strike of both hands is one strike
  const { snap } = snapper(positions, off);

  // Bar 1 starts on beat 1; notes before it are a pickup in a bar of their own.
  const { perBar, first } = arr.bar ?? barlines(arr, clock);
  const measure = perBar * DIVISIONS;
  const k = first * DIVISIONS;
  const firstDiv = Math.min(...positions.map((p) => snap.get(p)), ...named.map((s) => Math.round(clock(s.start)) * DIVISIONS));
  const shift = -(k + Math.floor((firstDiv - k) / measure) * measure);
  const place = (t) => clock(t) * DIVISIONS + shift;
  const placed = (list) => list.map((g) => ({ t: g.t, div: snap.get(g.pos) + shift, lead: g.notes.find((x) => isLead.has(x)), notes: g.notes }));
  const right = placed(groups.right);
  const [v1, v2] = handVoices(right, place, measure, 'tune');
  const [v5, v6] = handVoices(placed(groups.left), place, measure, 'bass');

  // No extra bar for the last chord dying away.
  const written = [...v1, ...v2, ...v5, ...v6];
  const lastBar = (Math.floor(Math.max(0, ...written.map((e) => e.startDiv)) / measure) + 1) * measure;
  for (const e of written) if (e.startDiv + e.durDiv - lastBar <= HALF) e.durDiv = Math.min(e.durDiv, lastBar - e.startDiv);
  const ends = written.map((e) => e.startDiv + e.durDiv);
  const chords = [];
  for (const s of named) {
    const div = Math.max(0, Math.round(clock(s.start)) * DIVISIONS + shift);
    const prev = chords.at(-1);
    if (prev && prev.div === div) prev.span = s;
    else if (prev?.span.chord.symbol !== s.chord.symbol || prev.span.unsure !== s.unsure) chords.push({ div, span: s });
  }
  const measures = Math.max(1, Math.ceil(Math.max(0, ...ends, ...chords.map((c) => c.div + 1)) / measure));

  const tune = toEvents(right.filter((g) => g.lead).map((g) => ({ ...g, notes: [g.lead] })), place);
  const time = beatTime(arr.beats, arr.bpm || 120, Math.min(...starts));
  const seconds = (div) => {
    const beat = Math.floor((div - shift) / DIVISIONS);
    const inside = div - shift - beat * DIVISIONS;
    return time(beat + (inside === DIVISIONS / 2 ? off : inside / DIVISIONS)); // swung eighths are written straight
  };
  // A new key signature stands at the bar where the first chord in the new key is.
  const keys = [{ div: 0, key: keyAt(arr, 0) ?? { tonic: 0, mode: 'major' } }];
  for (const k of (arr.keys ?? []).slice(1)) {
    const chord = chords.find((c) => c.span.start >= k.start - 0.01);
    const div = chord ? Math.round(chord.div / measure) * measure : Infinity;
    if (div < measures * measure) {
      while (keys.length && keys.at(-1).div >= div) keys.pop();
      keys.push({ div, key: k.key });
    }
  }
  return { keys, voices: { 1: v1, 2: v2, 5: v5, 6: v6 }, tune, chords, measures, measure, swing: off > 0.5, seconds };
}

// Longest first: written values that start on a beat, by beat of the bar.
const ON_BEAT = { 0: [48, 36, 24, 18, 12], 12: [24, 18, 12], 24: [24, 18, 12], 36: [12] };
const ON_BEAT_3 = { 0: [36, 24, 18, 12], 12: [24, 18, 12], 24: [12] };

/**
 * Written pieces of a note or rest, so the beats of the bar stay visible.
 * @param {number} start divisions from the start of the bar
 * @param {number} dur stays inside the bar
 * @param {number} [measure] divisions in a bar
 * @returns {number[]} durations in order
 */
export function pieces(start, dur, measure = MEASURE) {
  const onBeat = measure === MEASURE ? ON_BEAT : ON_BEAT_3;
  const out = [];
  let pos = start;
  let left = dur;
  while (left > 0) {
    const inBeat = pos % DIVISIONS;
    let take;
    if (inBeat === 0) take = onBeat[pos % measure].find((v) => (v === 18 ? left === v : v <= left)) ?? left;
    else if (pos % HALF === DIVISIONS / 2 && left >= DIVISIONS && left % 3 === 0) take = left === 18 ? 18 : DIVISIONS;
    else take = Math.min(left, DIVISIONS - inBeat);
    // Within a beat only single values exist: 5, 7, 10 and 11 never come up on the grids above.
    out.push(take);
    pos += take;
    left -= take;
  }
  return out;
}
