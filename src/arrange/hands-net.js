// Which hand plays a note: a small network (hands-model.json and .bin) that learned it from the 1,400 songs of the
// OpenScore Lieder Corpus (CC0) and from pop songs. It sees each note among the notes before, with and after it.
import { createRecurrent } from '../analysis/recurrent.js';

/** @typedef {import('../music/theory.js').Note} Note */

const WINDOW = 1.2; // s before and after a strike that are looked at
const INPUTS = 14;
const MIDDLE = 60; // where the hands meet when nobody says otherwise
const PULL = 1; // for each semitone that a note is on the other side of where the user lets them meet
const log = (x, most) => Math.log(Math.min(most, Math.max(0.03, x)));
const lowest = (strikes) => Math.min(...strikes.map((s) => s.notes[0].midi));
const highest = (strikes) => Math.max(...strikes.map((s) => s.notes.at(-1).midi));

/** From a note to the nearest one of a strike, in octaves. */
function step(m, strike) {
  let best = Infinity;
  for (const { midi } of strike?.notes ?? []) if (Math.abs(m - midi) < Math.abs(best)) best = m - midi;
  return Number.isFinite(best) ? Math.min(3, Math.max(-3, best / 12)) : 0;
}

/**
 * What the network sees of each note.
 * @param {{t:number, notes:Note[]}[]} strikes in time order, each from low to high
 */
export function handClues(strikes) {
  const rows = new Float32Array(INPUTS * strikes.reduce((n, s) => n + s.notes.length, 0));
  let at = 0;
  let from = 0;
  strikes.forEach(({ t, notes }, i) => {
    while (strikes[from].t <= t - WINDOW) from++;
    let to = i + 1;
    while (to < strikes.length && strikes[to].t < t + WINDOW) to++;
    const [before, after] = [strikes.slice(from, i), strikes.slice(i + 1, to)].map((x) => (x.length ? [lowest(x), highest(x)] : null));
    const gap = log(i ? t - strikes[i - 1].t : 2, 2);
    const next = log(i + 1 < strikes.length ? strikes[i + 1].t - t : 2, 2);
    notes.forEach(({ start, end, midi: m }, k) => {
      const above = notes.length - 1 - k;
      const far = (x, j) => (x ? (x[j] - m) / 12 : 0);
      rows.set([
        (m - MIDDLE) / 12, gap, next, log(end - start, 4), Math.min(k, 5) / 3, Math.min(above, 5) / 3,
        k ? (m - notes[k - 1].midi) / 12 : 0, above ? (notes[k + 1].midi - m) / 12 : 0,
        far(before, 0), far(before, 1), far(after, 0), far(after, 1), step(m, strikes[i - 1]), step(m, strikes[i + 1]),
      ], at);
      at += INPUTS;
    });
  });
  return rows;
}

/** Where the user lets the hands meet counts more than what the network says of the notes between there and the middle. */
function pull(m, split) {
  if (m < split) return PULL * Math.max(0, Math.min(split - MIDDLE, split - m));
  return -PULL * Math.max(0, Math.min(MIDDLE - split, m - split + 1));
}

/**
 * @param {{width:number, tensors:Record<string, Float32Array>}} model
 * @returns {(strikes:{t:number, notes:Note[]}[], split:number)=>Float64Array} for each note, strike by strike from low
 *   to high, the log odds that the left hand plays it
 */
export function createHandsNet(model) {
  const net = createRecurrent(model, INPUTS, 1);
  return (strikes, split) => {
    const said = net(handClues(strikes));
    if (split !== MIDDLE) strikes.flatMap((s) => s.notes).forEach((x, i) => (said[i] += pull(x.midi, split)));
    return said;
  };
}
