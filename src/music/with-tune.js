// A row of chords together with the tune of its song (pure): when each chord sounds, hands that leave the tune room, and
// what the piano plays. Times are seconds of the song.
import { engrave } from '../export/engrave.js';
import { voiceChords } from './jazzier.js';

const CROWDED = 67; // midi: a tune that is under this for a good part of its time...
const PART = 0.25; // ...as much as this, is played an octave higher
const HIGHEST = 96; // midi: only a few notes of a tune may be lifted over this...
const FEW = 0.05; // ...for this part of its time
const ROOM = 2; // half steps between the tune and the chord under it
const SHELL = 2; // notes of the right hand that always stay
const TOUCHES = 0.06; // s: a note that reaches less far into a chord does not belong to it
const SHORT = 0.15; // of the time of a chord: a note of the tune that is shorter may dip into it
const SOON = 0.5; // s: a bar line this near to a change of chords strikes nothing
const PICKUP = 4; // s of tune before the first chord
const JOINED = 0.98; // of its time a chord sounds: the next one is struck with fresh fingers
export const TOUCH = { chord: 54, tune: 92 }; // 1 soft to 127 hard

/** @typedef {{midi:number, start:number, end:number}} Sung */
/** @typedef {{start:number, end:number}} Span */
/** @typedef {{notes:Sung[], bars:number[], beats:number[]}} Tune notes: as high as they are played here; bars, beats: where they begin */

/**
 * The tune of a sheet as it is written, high enough to have the chords under it.
 * @param {import('./theory.js').Arrangement} arr @returns {Tune|null} null: there is none
 */
export function tuneOf(arr) {
  if (!arr.melody?.length || !arr.beats?.length) return null;
  const { tune, measures, measure, seconds } = engrave(arr);
  const notes = tune.flatMap((e) => e.notes.map(({ midi }) => ({ midi, start: seconds(e.startDiv), end: seconds(e.startDiv + e.durDiv) })));
  if (!notes.length) return null;
  return { notes: lifted(notes), bars: Array.from({ length: measures }, (_, i) => seconds(i * measure)), beats: arr.beats };
}

/** @param {Sung[]} notes @returns {Sung[]} */
export function lifted(notes) {
  const sum = (list) => list.reduce((s, n) => s + n.end - n.start, 0);
  const part = (list) => sum(list) / sum(notes);
  const up = part(notes.filter((n) => n.midi < CROWDED)) >= PART && part(notes.filter((n) => n.midi + 12 > HIGHEST)) < FEW ? 12 : 0;
  return notes.map((n) => ({ ...n, midi: n.midi + up }));
}

/**
 * When each chord of a row sounds. One without a time was put in: it shares the second half of the chord before, from a beat on.
 * @param {{start?:number, end?:number}[]} row @param {number[]} [beats] @returns {Span[]|null} null: nobody knows
 */
export function timesOf(row, beats = []) {
  /** @type {Span[]} */ const out = [];
  for (let i = 0; i < row.length; ) {
    const { start, end } = row[i];
    if (start === undefined || end === undefined || !(end > start)) return null;
    let more = 0;
    while (i + more + 1 < row.length && row[i + more + 1].start === undefined) more++;
    const cuts = [start];
    for (let k = 0; k < more; k++) {
      const t = k ? cuts.at(-1) + (end - cuts.at(-1)) / (more - k + 1) : (start + end) / 2;
      const beat = beats.reduce((best, b) => (Math.abs(b - t) <= Math.abs(best - t) ? b : best), -Infinity);
      cuts.push(beat > cuts.at(-1) + 0.1 && beat < end - 0.1 ? beat : t);
    }
    cuts.push(end);
    for (let k = 0; k <= more; k++) out.push({ start: cuts[k], end: cuts[k + 1] });
    i += more + 1;
  }
  return out;
}

/** The notes of the tune that sound in a stretch of time. @param {Sung[]} notes @param {Span} span */
const within = (notes, { start, end }) => notes.filter((n) => Math.min(n.end, end) - Math.max(n.start, start) > TOUCHES);

/** How low the tune goes over a chord, short notes aside; Infinity where it rests. @param {Sung[]} notes @param {Span} span */
function lowest(notes, { start, end }) {
  const sung = within(notes, { start, end }).sort((a, b) => a.midi - b.midi);
  const long = (n) => Math.min(n.end, end) - Math.max(n.start, start) >= SHORT * (end - start);
  return (sung.find(long) ?? sung[0])?.midi ?? Infinity;
}

/**
 * Two hands for each chord, under the tune.
 * @param {string[]} symbols @param {Span[]} spans @param {Sung[]} notes @returns {{lh:number[], rh:number[]}[]}
 */
export function handsUnder(symbols, spans, notes) {
  const tops = spans.map((span) => lowest(notes, span) - ROOM);
  return voiceChords(symbols, null, tops).map(({ lh, rh }, i) => {
    const up = [...rh].sort((a, b) => a - b);
    return { lh, rh: up.filter((m, n) => n < SHELL || m <= tops[i]) };
  });
}

/**
 * What the piano plays from one chord of a row to another: the chords, struck again in each new bar, and the tune over them.
 * @param {{spans:Span[], hands:{lh:number[], rh:number[]}[], tune:Tune, from?:number, to?:number, most?:number}} what from, to: places in the row, to is the
 *   last; most: seconds after which it ends
 * @returns {{at:number, midis:number[], dur:number, touch:number, card?:number, sung?:boolean}[]} in order; at: seconds after the first; card: this
 *   chord of the row begins; sung: a note of the tune
 */
export function playedWithTune({ spans, hands, tune, from = 0, to = spans.length - 1, most = Infinity }) {
  const end = Math.min(spans[to].end, spans[from].start + most);
  const upbeat = from || to < spans.length - 1 ? [] : tune.notes.filter((n) => n.start < spans[0].start && n.start > spans[0].start - PICKUP);
  const begin = upbeat[0]?.start ?? spans[from].start;
  const out = [];
  for (let i = from; i <= to && spans[i].start < end; i++) {
    const { start } = spans[i];
    const last = Math.min(end, spans[i].end);
    const strikes = [start, ...tune.bars.filter((b) => b > start + SOON && b < last - SOON)];
    strikes.forEach((at, k) => {
      out.push({ at: at - begin, midis: [...hands[i].lh, ...hands[i].rh], dur: ((strikes[k + 1] ?? last) - at) * JOINED, touch: TOUCH.chord, ...(k ? {} : { card: i }) });
    });
  }
  for (const n of within(tune.notes, { start: begin, end })) {
    const at = Math.max(begin, n.start);
    out.push({ at: at - begin, midis: [n.midi], dur: Math.min(end, n.end) - at, touch: TOUCH.tune, sung: true });
  }
  return out.sort((a, b) => a.at - b.at);
}
