// Turn an arrangement into clean notation: which beat and bar each note falls
// on, one rhythm per hand where possible, and rests only where the player
// really stops. 12 divisions per quarter, in 4/4 or, for a waltz, 3/4.

import { barlines } from '../analysis/bars.js';
import { DIVISIONS, beatClock, beatTime, swung, together } from '../analysis/rhythm.js';
import { rolledChords } from '../arrange/rolls.js';
import { keyAt } from '../music/key-changes.js';
import { handVoices, toEvents } from './hand-voices.js';
import { MEASURE, pieces } from './pieces.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('./hand-voices.js').Event} Event */

export { DIVISIONS, MEASURE, pieces };
const HALF = 2 * DIVISIONS;

const SAME_STRIKE = 0.035; // s, notes this close are one chord
const SLOW_ROLL = 0.07; // s from its first note to its last: rolled on purpose
const NEAR = 0.1; // beats, or half as much from the middle of one

const inTime = (notes) => [...notes].sort((a, b) => a.start - b.start);

/** Notes grouped into strikes, in time order: what one hand plays at once. A rolled chord is one of them. */
function strikes(notes, clock, rolls) {
  const out = [];
  const rolled = new Map();
  for (const x of inTime(notes)) {
    const roll = rolls.get(x);
    const last = roll ? rolled.get(roll) : out.at(-1);
    if (last && (roll || (!last.roll && x.start - last.t < SAME_STRIKE))) last.notes.push(x);
    else out.push({ t: x.start, pos: roll ? strongest(clock(roll.from), clock(roll.to)) : clock(x.start), notes: [x], ...(roll ? { roll } : {}) });
    if (roll) rolled.set(roll, last ?? out.at(-1));
  }
  return out;
}

const SLIDE = 0.09; // s from one small note to the next
const STEPS = 2; // semitones
const SMALL = 4; // more of them in a row are a run
const STAYS = 2; // times the time between them: so long the note they lead to is left alone
const SAME_PACE = 1.4; // times that: what comes just before them belongs to the same run
/** Quick steps into a note, played by one hand, have no place of their own in the beat: they get that of the note. */
function slides(list) {
  const leads = (a, b) => !a.roll && a.notes.length === 1 && b.t - a.t < SLIDE && b.notes.some((y) => y.midi !== a.notes[0].midi && Math.abs(y.midi - a.notes[0].midi) <= STEPS);
  for (let to = list.length - 1; to > 0; to--) {
    let from = to;
    while (from > 0 && leads(list[from - 1], list[from])) from--;
    if (from === to || to - from > SMALL) continue;
    const pace = (list[to].t - list[from].t) / (to - from);
    if (list[to + 1]?.t - list[to].t < STAYS * pace || list[from].t - list[from - 1]?.t < SAME_PACE * pace) continue;
    for (let i = from; i < to; i++) list[i].pos = list[to].pos;
    to = from + 1;
  }
  return list;
}

/** Where a rolled chord is written: on the beat it passes, or on the middle of one. */
function strongest(from, to) {
  for (const parts of [1, 2]) {
    const at = Math.floor(to * parts + NEAR) / parts;
    if (at * parts >= from * parts - NEAR) return at;
  }
  return (from + to) / 2;
}

const THIRDS = 0.8; // of the beats that are divided at all
const OFTEN = 0.25; // of all beats
const ENOUGH = 8; // beats
/** Whether a piece goes in thirds of the beat, so that 12/8 is easier to read than a 3 over every beat. @param {number[]} divs */
function inThirds(divs) {
  const beats = new Map();
  for (const div of divs) {
    const beat = Math.floor(div / DIVISIONS);
    beats.set(beat, [...(beats.get(beat) ?? []), div - beat * DIVISIONS]);
  }
  const all = [...beats.values()];
  const thirds = all.filter((places) => places.some((p) => p === 4 || p === 8)).length;
  const halves = all.filter((places) => places.some((p) => p % 2 || p === 6) && !places.some((p) => p === 4 || p === 8)).length;
  return thirds >= Math.max(ENOUGH, OFTEN * all.length) && thirds > THIRDS * (thirds + halves);
}

/** Notes that already stand on places of the sheet, as in the easy version. */
const onGrid = (positions, off) => new Map(positions.map((p) => {
  const beat = Math.floor(p + 1e-4);
  const inside = p - beat;
  return [p, beat * DIVISIONS + (off > 0.5 && Math.abs(inside - off) < 1e-3 ? DIVISIONS / 2 : Math.round(inside * 2 * DIVISIONS) / 2)];
}));

/** Whether a rolled chord gets its sign. Nobody can strike more than a tenth at once, and three notes one by one are meant so. */
const isSlow = ({ from, to, notes }) => notes.length > 2 && to - from >= SLOW_ROLL;

/**
 * The arrangement as written music. Voices: 1 = melody and 2 = chords in the
 * right hand, 5 = bass and 6 = chords in the left hand. Voices 2 and 6 are
 * only used where the hand really plays two rhythms at once.
 * @param {Arrangement} arr
 * @returns {{voices:Record<1|2|5|6, Event[]>, chords:{div:number, span:import('../music/theory.js').ChordSpan}[], tune:Event[], measures:number, measure:number, swing:boolean, off:number, compound:boolean, seconds:(div:number)=>number}} measure = divisions in a bar;
 *   tune = the melody alone; compound = its beats are thirds nearly all the time: 12/8, or 9/8; seconds = when a written position was played in the recording
 */
export function engrave(arr) {
  if (!done.has(arr)) done.set(arr, write(arr));
  return done.get(arr);
}
const done = new WeakMap(); // the score, the files and the player all ask for the same arrangement, and nobody changes it

function write(arr) {
  const all = [...arr.melody, ...arr.voicing, ...arr.bass];
  const named = arr.chords.filter((s) => s.chord.symbol !== '');
  const starts = [...all, ...named].map((x) => x.start);
  if (!starts.length) return { keys: [{ div: 0, key: arr.key ?? { tonic: 0, mode: 'major' } }], voices: { 1: [], 2: [], 5: [], 6: [] }, tune: [], chords: [], measures: 1, measure: MEASURE, swing: false, off: 0.5, compound: false, seconds: () => 0 };
  const clock = beatClock(arr.beats, arr.bpm || 120, Math.min(...starts));

  const isLead = new Set([...arr.melody, ...arr.bass]);
  const played = (hand) => arr.voicing.filter((x) => (x.hand ?? (x.midi < arr.split ? 'L' : 'R')) === hand);
  const [right, left] = [[...arr.melody, ...played('R')], [...arr.bass, ...played('L')]];
  const rolls = rolledChords(left, right);
  const groups = { right: slides(strikes(right, clock, rolls)), left: slides(strikes(left, clock, rolls)) };
  // What both hands strike together shares one position.
  const lined = Object.values(groups).flat().sort((a, b) => a.t - b.t);
  let lead = null;
  for (const g of lined) {
    if (!lead || g.t - lead.t >= SAME_STRIKE) lead = g;
    else if (g.roll && !lead.roll) lead.pos = g.pos;
    else g.pos = lead.pos;
  }
  const positions = lined.map((g) => g.pos);
  const off = arr.grid?.off ?? swung([...new Set(positions)]); // a strike of both hands is one strike
  const hands = new Map();
  for (const [hand, list] of [[1, groups.left], [2, groups.right]]) for (const g of list) hands.set(g.pos, (hands.get(g.pos) ?? 0) | hand);
  const snap = arr.grid && !arr.grid.bars ? onGrid(positions, off) : together(positions, off, arr.bpm || 120, hands).snap;

  const compound = arr.grid?.compound ?? (off === 0.5 && inThirds([...snap.values()]));

  // Bar 1 starts on beat 1; notes before it are a pickup in a bar of their own.
  const { perBar, first } = arr.bar ?? barlines(arr, clock);
  const measure = perBar * DIVISIONS;
  const k = first * DIVISIONS;
  const firstDiv = Math.min(...positions.map((p) => snap.get(p)), ...named.map((s) => Math.round(clock(s.start)) * DIVISIONS));
  // Another part of the same song has the bars of its sheet, and more before them when it begins earlier.
  const more = arr.grid?.bars ? Math.max(0, Math.ceil(-(firstDiv + arr.grid.shift) / measure)) : 0;
  const shift = arr.grid?.bars ? arr.grid.shift + more * measure : -(k + Math.floor((firstDiv - k) / measure) * measure);
  const place = (t) => clock(t) * DIVISIONS + shift;
  const under = (g) => g.roll.notes.filter((x) => x.start < g.t && !g.notes.includes(x)).length; // notes of its chord that the other hand plays first
  const placed = (list) =>
    list.map((g) => ({ t: g.t, div: snap.get(g.pos) + shift, lead: g.notes.find((x) => isLead.has(x)), notes: g.notes, ...(g.roll && isSlow(g.roll) ? { roll: under(g) } : {}) }));
  const upper = placed(groups.right);
  const [v1, v2] = handVoices(upper, place, measure, 'tune', compound);
  const [v5, v6] = handVoices(placed(groups.left), place, measure, 'bass', compound);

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
  const measures = Math.max((arr.grid?.bars ?? 1) + more, Math.ceil(Math.max(0, ...ends, ...chords.map((c) => c.div + 1)) / measure));

  const tune = toEvents(upper.filter((g) => g.lead).map((g) => ({ ...g, notes: [g.lead] })), place);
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
  return { keys, voices: { 1: v1, 2: v2, 5: v5, 6: v6 }, tune, chords, measures, measure, shift, swing: off > 0.5, off, compound, seconds };
}
