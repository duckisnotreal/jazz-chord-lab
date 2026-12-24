// The barlines, put right by hand: from a bar on, all of them move some beats
// earlier or later. The notes, the chords and the tempo stay as they are.

import { squareOff } from './bars.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {Map<number, number>} Moves a bar as it was found, and how many beats it and all after it move */

/** Which beats the bars start on, as they were found. */
function onesOf({ beats, bar }) {
  const ones = [];
  for (let b = bar.first; b < beats.length; b += bar.perBar) ones.push(b);
  return ones;
}

/** The same after the moves; some are before the first beat or after the last one. */
function movedOnes(arr, moves) {
  let by = 0;
  return onesOf(arr).map((b, i) => b + (by += moves.get(i) ?? 0));
}

/** When a bar starts after the moves, in seconds. @param {Arrangement} arr @param {Moves} moves @param {number} bar */
export function startOf(arr, moves, bar) {
  const { beats } = arr;
  return beats[Math.max(0, Math.min(beats.length - 1, movedOnes(arr, moves)[bar] ?? 0))];
}

/**
 * Which bar, as it was found, now starts at this time.
 * @param {Arrangement} arr as it was found
 * @param {Moves} moves
 * @param {number} t in seconds
 */
export function barAt(arr, moves, t) {
  let best = 0;
  let off = Infinity;
  movedOnes(arr, moves).forEach((b, i) => {
    const d = Math.abs((arr.beats[b] ?? Infinity) - t);
    if (d < off) [best, off] = [i, d];
  });
  return best;
}

/**
 * @param {Arrangement} arr as it was found
 * @param {Moves} moves
 * @returns {Arrangement}
 */
export function moveBars(arr, moves) {
  if (![...moves.values()].some(Boolean)) return arr;
  const starts = [];
  for (const b of movedOnes(arr, moves)) {
    if (b < 0 || b >= arr.beats.length) continue;
    while (starts.length && starts.at(-1) >= b) starts.pop(); // moved over the bars before
    starts.push(b);
  }
  if (!starts.length) return arr;
  const { perBar } = arr.bar;
  const strikes = [...arr.melody, ...arr.voicing, ...arr.bass].map((x) => x.start);
  const { beats, first } = squareOff(arr.beats, starts, strikes, perBar);
  return { ...arr, beats, bar: { perBar, first } };
}
