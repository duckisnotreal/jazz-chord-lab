// Where the bars start: chords change and the bass plays on beat 1. That tells
// bars of three from bars of four; in 4/4 a small network then finds beat 1 (see
// bar-net.js). A player who waits or hurries makes the beat tracker count a beat
// too many or too few; from there on every barline would be in the wrong place.
// So the count may slip, and that bar is put right.
//
// Bars right on songs the network was not fitted on, with the beat put right
// first (offbeat.js): 95% of the jazz songs, 93% of plain tunes, 80% of the pop
// performances.

import { placeBeats } from './bar-net.js';
import { beatClock } from './rhythm.js';

const DOWNBEAT_LEAD = 1.15; // how much better another beat 1 must fit to move the barlines
const WALTZ_LEAD = 1.4; // how much better bars of three must fit than bars of four
const WALTZ_SHARE = 0.6; // this much of the changes and bass notes must be on beat 1
const WALTZ_CHANGES = 4; // chord changes needed to tell
const ON_BEAT = 0.3; // of a beat
const BASS_VOTE = 0.3;
const HALF_BAR = 0.5; // what beat 3 counts for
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

/** A bar with one beat too many: without the beat that has the least to say around it, the latest of those. */
function dropBeat(bar, next, strikes) {
  const edge = [...bar, next];
  const busy = (i) => strikes.filter((t) => t > edge[i - 1] + LATE && t < edge[i + 1] - LATE).length;
  let best = 1;
  for (let i = 2; i < bar.length; i++) if (busy(i) <= busy(best)) best = i;
  return bar.filter((_, i) => i !== best);
}

/** A bar cut short: its beats stay, the missing ones pass in a moment before the next bar. */
function fillBar(bar, next, perBar) {
  const missing = perBar - bar.length;
  const step = Math.min(MOMENT, (next - bar.at(-1)) / (missing + 1));
  return [...bar, ...Array.from({ length: missing }, (_, i) => next - (missing - i) * step)];
}

/**
 * Every bar gets the same number of beats.
 * @param {number[]} beats
 * @param {number[]} starts which of them start a bar, rising
 * @param {number[]} strikes when notes start, in seconds
 * @param {number} perBar
 * @returns {{beats:number[], first:number, found:{beats:number[], starts:number[]}}} first = the first beat 1; found = what it was made from
 */
export function squareOff(beats, starts, strikes, perBar) {
  const out = beats.slice(0, starts[0]);
  for (let k = 0; k + 1 < starts.length; k++) {
    const next = beats[starts[k + 1]];
    const bar = beats.slice(starts[k], starts[k + 1]);
    while (bar.length > perBar + 1) out.push(...bar.splice(0, perBar));
    out.push(...(bar.length > perBar ? dropBeat(bar, next, strikes) : fillBar(bar, next, perBar)));
  }
  return { beats: [...out, ...beats.slice(starts.at(-1))], first: starts[0] % perBar, found: { beats, starts } };
}

/**
 * Puts those bars right that the player stretched or cut short: after it every
 * bar has four beats.
 * @param {number[]} beats
 * @param {number[]} ones which of them are beat 1
 * @param {number[]} changes when the chord changes, in seconds
 * @param {number[]} strikes when notes start, in seconds
 * @returns {{beats:number[], first:number}} first = the first beat 1
 */
export function evenBars(beats, ones, changes, strikes) {
  if (ones.every((b, i) => !i || b - ones[i - 1] === PER_BAR)) return { beats, first: ones[0] };
  // A single beat is no bar: of two beats in a row that could be beat 1, the one where the chord changes is.
  const change = (b) => changes.some((t) => Math.abs(t - beats[b]) < ON_BEAT * ((beats[b + 1] ?? Infinity) - beats[b]));
  const starts = [];
  for (const b of ones) {
    if (starts.length && b - starts.at(-1) === 1) {
      if (!change(b)) continue;
      starts.pop();
    }
    starts.push(b);
  }
  return squareOff(beats, starts, strikes, PER_BAR);
}

/**
 * The bars of a song: in 4/4 the network says where they start.
 * @param {number[]} beats
 * @param {number} bpm
 * @param {{chords:any[], bass:any[], melody:any[], notes:any[]}} played
 * @param {((t:number)=>number|null)|null} [said] what the beat network says about beat 1, see barsSaid
 * @returns {{beats:number[], bar?:{perBar:number, first:number}}} bar = as from barlines()
 */
export function findBars(beats, bpm, played, said) {
  if (beats.length < FEW) return { beats };
  const voted = barlines(played, beatClock(beats, bpm, beats[0]));
  if (voted.perBar !== PER_BAR) return { beats, bar: voted };
  const ones = placeBeats(beats, played, voted.first, said).flatMap((p, i) => (p === 0 ? [i] : []));
  if (!ones.length) return { beats, bar: voted };
  const { chords, notes } = played;
  const changes = chords.filter((s, i) => i && s.chord.symbol !== chords[i - 1].chord.symbol).map((s) => s.start);
  const even = evenBars(beats, ones, changes, notes.map((x) => x.start));
  return { beats: even.beats, bar: { perBar: PER_BAR, first: even.first, found: even.found } };
}
