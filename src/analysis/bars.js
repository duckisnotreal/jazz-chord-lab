// Where the bars start: chords change and the bass plays on beat 1. A player who
// waits or hurries makes the beat tracker count a beat too many or too few; from
// there on every barline would be in the wrong place. So the count may slip,
// where the chords after it clearly say so, and that bar is put right.

import { beatClock } from './rhythm.js';

const DOWNBEAT_LEAD = 1.15; // how much better another beat 1 must fit to move the barlines
const WALTZ_LEAD = 1.4; // how much better bars of three must fit than bars of four
const WALTZ_SHARE = 0.6; // this much of the changes and bass notes must be on beat 1
const WALTZ_CHANGES = 4; // chord changes needed to tell
const ON_BEAT = 0.3; // of a beat
const BASS_VOTE = 0.3;
const HALF_BAR = 0.5; // what beat 3 counts for
const SLIP = 2.4; // votes that a slip costs. Fitted on 65 pop performances (bars right: 66% -> 71%); jazz songs stay as they are
const FEW = 8; // beats that say nothing
const PER_BAR = 4;
const LATE = 0.05; // s
const MOMENT = 0.03; // s

/** @returns {{votes:[number, number][], changes:number}} [beat, weight]; changes = chord changes on a beat */
function votesFor({ chords, bass }, clock) {
  const votes = [];
  let changes = 0;
  const vote = (t, w) => {
    const b = Math.round(clock(t));
    if (Math.abs(clock(t) - b) > ON_BEAT) return false;
    votes.push([b, w]);
    return true;
  };
  let prev = '';
  for (const s of chords) {
    if (s.chord.symbol !== '' && s.chord.symbol !== prev && vote(s.start, 1)) changes++;
    prev = s.chord.symbol;
  }
  for (const x of bass) vote(x.start, BASS_VOTE * Math.min(1, x.end - x.start));
  return { votes, changes };
}

/** Votes for each beat of a bar of n; `half` is what the beat two later counts for. */
function fit(votes, n, half = 0) {
  const out = Array(n).fill(0);
  for (const [b, w] of votes) {
    for (let k = 0; k < n; k++) {
      const d = (((b - k) % n) + n) % n;
      if (d === 0) out[k] += w;
      else if (d === 2) out[k] += w * half;
    }
  }
  return out;
}

/**
 * How many beats a bar has (4, or 3 in a waltz) and which beat is the first beat 1.
 * @returns {{perBar:number, first:number}}
 */
export function barlines(arr, clock) {
  const { votes, changes } = votesFor(arr, clock);
  const three = fit(votes, 3);
  const onOne = Math.max(...three);
  const waltz = changes >= WALTZ_CHANGES && onOne > WALTZ_LEAD * Math.max(...fit(votes, 4)) && onOne >= WALTZ_SHARE * votes.reduce((a, [, w]) => a + w, 0);
  const beats = waltz ? three : fit(votes, 4, HALF_BAR);
  const k = beats.indexOf(Math.max(...beats));
  return { perBar: beats.length, first: beats[k] > DOWNBEAT_LEAD * beats[0] ? k : 0 };
}

/**
 * The best count (0 = beat 1) for every beat, when it may slip.
 * @param {number[]} weight votes on each beat
 */
function count(weight) {
  let score = Array(PER_BAR).fill(0);
  const from = [];
  for (const w of weight) {
    const back = [];
    score = score.map((_, p) => {
      let best = -Infinity;
      for (let q = 0; q < PER_BAR; q++) {
        const s = score[q] - (p === (q + 1) % PER_BAR ? 0 : SLIP);
        if (s > best) [best, back[p]] = [s, q];
      }
      return best + (p === 0 ? w : p === 2 ? w * HALF_BAR : 0);
    });
    from.push(back);
  }
  const out = [];
  let p = score.indexOf(Math.max(...score));
  for (let i = weight.length - 1; i >= 0; i--) {
    out[i] = p;
    p = from[i][p];
  }
  return out;
}

/** A bar with one beat too many: without the beat that has the least to say around it, the latest of those. */
function dropBeat(bar, next, strikes) {
  const edge = [...bar, next];
  const busy = (i) => strikes.filter((t) => t > edge[i - 1] + LATE && t < edge[i + 1] - LATE).length;
  let best = 1;
  for (let i = 2; i < bar.length; i++) if (busy(i) <= busy(best)) best = i;
  return bar.filter((_, i) => i !== best);
}

/** A bar cut short: its beats stay, the missing ones pass in a moment before the next bar. */
function fillBar(bar, next) {
  const missing = PER_BAR - bar.length;
  const step = Math.min(MOMENT, (next - bar.at(-1)) / (missing + 1));
  return [...bar, ...Array.from({ length: missing }, (_, i) => next - (missing - i) * step)];
}

/**
 * The beats, with those bars put right that the player stretched or cut short:
 * after it every bar of 4/4 has four beats.
 * @param {number[]} beats
 * @param {number} bpm
 * @param {{chords:any[], bass:any[]}} played
 * @param {number[]} [strikes] when notes start, in seconds
 * @returns {number[]} the same list when nothing slips
 */
export function steadyBars(beats, bpm, played, strikes = []) {
  if (beats.length < FEW) return beats;
  const clock = beatClock(beats, bpm, beats[0]);
  if (barlines(played, clock).perBar !== PER_BAR) return beats;
  const weight = Array(beats.length).fill(0);
  for (const [b, w] of votesFor(played, clock).votes) if (b >= 0 && b < beats.length) weight[b] += w;
  const place = count(weight);
  if (place.every((p, i) => !i || p === (place[i - 1] + 1) % PER_BAR)) return beats;
  const ones = place.flatMap((p, i) => (p === 0 ? [i] : []));
  // A single beat is no bar: of two beats in a row that could be beat 1, the one with the votes is.
  const starts = [];
  for (const b of ones) {
    if (starts.length && b - starts.at(-1) === 1) {
      if (weight[b] <= weight[starts.at(-1)]) continue;
      starts.pop();
    }
    starts.push(b);
  }
  const out = beats.slice(0, starts[0]);
  for (let k = 0; k + 1 < starts.length; k++) {
    const next = beats[starts[k + 1]];
    let bar = beats.slice(starts[k], starts[k + 1]);
    while (bar.length > PER_BAR + 1) out.push(...bar.splice(0, PER_BAR));
    if (bar.length === 1) bar = [...out.splice(-PER_BAR), ...bar];
    out.push(...(bar.length > PER_BAR ? dropBeat(bar, next, strikes) : fillBar(bar, next)));
  }
  return [...out, ...beats.slice(starts.at(-1))];
}
