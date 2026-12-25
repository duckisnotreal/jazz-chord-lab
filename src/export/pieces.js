// How long notes are cut into written values, tied together, so that one sees the beats of the bar.
import { DIVISIONS } from '../analysis/rhythm.js';

export const MEASURE = 4 * DIVISIONS; // a bar of 4/4
const HALF = 2 * DIVISIONS;

// Longest first: written values that start on a beat, by beat of the bar.
const ON_BEAT = { 0: [48, 36, 24, 18, 12], 12: [24, 18, 12], 24: [24, 18, 12], 36: [12] };
const ON_BEAT_3 = { 0: [36, 24, 18, 12], 12: [24, 18, 12], 24: [12] };
// The same in compound time (12/8, 9/8), where a beat is a dotted quarter.
const ON_DOTTED = { 48: { 0: [48, 24, 12], 12: [12], 24: [24, 12], 36: [12] }, 36: { 0: [24, 12], 12: [24, 12], 24: [12] } };

/**
 * How a beat is written, from the places in it where something starts or ends: 0 = in halves, quarters and eighths,
 * otherwise in triplets that are so long (12 = one for the whole beat, 6 = two, 3 = four).
 * @param {number[]} places divisions from the beat
 */
export function groupOf(places) {
  if (places.every((p) => p % 1.5 === 0)) return 0;
  if (places.some((p) => p % 2)) return 3;
  return places.includes(DIVISIONS / 2) ? DIVISIONS / 2 : DIVISIONS;
}

/** The first written value of a note that begins and ends in one beat. */
function inside(from, dur, group) {
  if (group === DIVISIONS) return from % 4 ? 2 : [8, 4, 2].find((v) => v <= dur);
  if (group) {
    const at = from % group;
    return at || dur < group ? Math.min(dur, group - at) : dur - (dur % group);
  }
  if (from % 3 === 0 && dur % 3 === 0) return dur;
  return from % 3 ? 1.5 : [6, 4.5, 3, 1.5].find((v) => v <= dur && from % (v === 4.5 ? 6 : v) === 0);
}

/** The same in compound time: thirds of the beat are eighths, and two or four in a beat are dotted ones. */
function insideDotted(from, dur) {
  const all = (n) => from % n === 0 && dur % n === 0;
  if (all(2) && !(from % 6 === 0 && dur === 6)) return from % 4 ? 2 : [8, 4, 2].find((v) => v <= dur);
  if (all(1.5)) return [6, 3, 1.5].find((v) => v <= dur && from % v === 0);
  return [8, 4, 2, 1].find((v) => v <= dur && from % Math.min(v, 4) === 0);
}

/** The groups that a note needs by itself. */
const alone = (from, to) => (at) => {
  const beat = Math.floor(at / DIVISIONS);
  return groupOf([from, to].filter((d) => Math.floor(d / DIVISIONS) === beat).map((d) => d % DIVISIONS));
};

/**
 * Written pieces of a note or rest, so the beats of the bar stay visible.
 * @param {number} start divisions from the start of the bar
 * @param {number} dur stays inside the bar
 * @param {number} [measure] divisions in a bar
 * @param {(at:number)=>number} [group] how the beat at this place is written, see groupOf
 * @param {boolean} [compound] in compound time
 * @returns {number[]} durations in order
 */
export function pieces(start, dur, measure = MEASURE, group = alone(start, start + dur), compound = false) {
  if (compound) return dotted(start, dur, measure);
  const onBeat = measure === MEASURE ? ON_BEAT : ON_BEAT_3;
  const out = [];
  let pos = start;
  let left = dur;
  while (left > 0) {
    const inBeat = pos % DIVISIONS;
    let take;
    if (inBeat === 0) take = onBeat[pos % measure].find((v) => (v === 18 ? left === v : v <= left)) ?? inside(0, left, group(pos));
    else if (pos % HALF === DIVISIONS / 2 && left >= DIVISIONS && left % 3 === 0) take = left === 18 ? 18 : DIVISIONS;
    else take = inside(inBeat, Math.min(left, DIVISIONS - inBeat), group(pos));
    out.push(take);
    pos += take;
    left -= take;
  }
  return out;
}

function dotted(start, dur, measure) {
  const out = [];
  for (let pos = start; pos < start + dur; pos += out.at(-1)) {
    const left = start + dur - pos;
    const inBeat = pos % DIVISIONS;
    out.push((inBeat ? undefined : ON_DOTTED[measure][pos % measure].find((v) => v <= left)) ?? insideDotted(inBeat, Math.min(left, DIVISIONS - inBeat)));
  }
  return out;
}

/**
 * Where a note is written anew, tied to the piece before: in each of its bars, at each of its pieces.
 * @param {number} from divisions from the start of the sheet
 * @param {number} to
 * @param {number} measure
 * @param {(at:number)=>number} [group] as for pieces(), from the start of the sheet
 * @param {boolean} [compound]
 * @returns {{at:number, dur:number}[]}
 */
export function cuts(from, to, measure, group = alone(from, to), compound = false) {
  const out = [];
  for (let at = from; at < to; ) {
    const bar = Math.floor(at / measure) * measure;
    for (const dur of pieces(at - bar, Math.min(to, bar + measure) - at, measure, (x) => group(bar + x), compound)) {
      out.push({ at, dur });
      at += dur;
    }
  }
  return out;
}
