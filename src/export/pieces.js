// How long notes are cut into written values, tied together, so that one sees the beats of the bar.
import { DIVISIONS } from '../analysis/rhythm.js';

export const MEASURE = 4 * DIVISIONS; // a bar of 4/4
const HALF = 2 * DIVISIONS;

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

/**
 * Where a note is written anew, tied to the piece before: in each of its bars, at each of its pieces.
 * @param {number} from divisions from the start of the sheet
 * @param {number} to
 * @param {number} measure
 * @returns {{at:number, dur:number}[]}
 */
export function cuts(from, to, measure) {
  const out = [];
  for (let at = from; at < to; ) {
    const bar = Math.floor(at / measure) * measure;
    for (const dur of pieces(at - bar, Math.min(to, bar + measure) - at, measure)) {
      out.push({ at, dur });
      at += dur;
    }
  }
  return out;
}
