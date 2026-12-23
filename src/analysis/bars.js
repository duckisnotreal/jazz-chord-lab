// Where the bars start: chords change and the bass plays on beat 1. A player who
// waits or hurries makes the beat tracker count a beat too many or too few; from
// there on every barline would be in the wrong place. So the count may slip,
// where the chords after it clearly say so, and that bar is stretched to fit.

import { beatClock } from './rhythm.js';

const DOWNBEAT_LEAD = 1.15; // how much better another beat 1 must fit to move the barlines
const WALTZ_LEAD = 1.4; // how much better bars of three must fit than bars of four
const WALTZ_SHARE = 0.6; // this much of the changes and bass notes must be on beat 1
const WALTZ_CHANGES = 4; // chord changes needed to tell
const ON_BEAT = 0.3; // of a beat
const BASS_VOTE = 0.3;
const HALF_BAR = 0.5; // what beat 3 counts for
const SLIP = 3.2; // votes that a slip by one beat costs
const SLIP_TWO = 4.5; // by half a bar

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
function count(weight, slips) {
  const N = 4;
  let score = Array(N).fill(0);
  const from = [];
  for (const w of weight) {
    const back = [];
    score = Array.from({ length: N }, (_, p) => {
      let best = -Infinity;
      for (let q = 0; q < N; q++) {
        const off = (p - q - 1 + 2 * N) % N; // 0: the next beat, as it should be
        const s = score[q] - slips[off];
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

/**
 * The beats, with those bars evened out that the player stretched or cut short:
 * after it every bar of 4/4 has four beats.
 * @param {number[]} beats
 * @param {number} bpm
 * @param {{chords:any[], bass:any[]}} played
 * @returns {number[]} the same list when nothing slips
 */
export function steadyBars(beats, bpm, played, slip = [0, SLIP, SLIP_TWO, SLIP]) {
  if (beats.length < 8) return beats;
  const clock = beatClock(beats, bpm, beats[0]);
  if (barlines(played, clock).perBar !== 4) return beats;
  const weight = Array(beats.length).fill(0);
  for (const [b, w] of votesFor(played, clock).votes) if (b >= 0 && b < beats.length) weight[b] += w;
  const place = count(weight, slip);
  if (place.every((p, i) => !i || p === (place[i - 1] + 1) % 4)) return beats;
  const ones = place.flatMap((p, i) => (p === 0 ? [i] : []));
  const out = beats.slice(0, ones[0]);
  for (let k = 0; k < ones.length; k++) {
    const a = ones[k];
    const b = ones[k + 1];
    if (b === undefined) {
      out.push(...beats.slice(a));
      break;
    }
    const long = b - a;
    const bars = Math.max(1, Math.round(long / 4));
    if (long === 4 * bars) out.push(...beats.slice(a, b));
    else for (let i = 0; i < 4 * bars; i++) {
      const at = a + (i * long) / (4 * bars); // the tracked beats still give the pulse
      const lo = Math.floor(at);
      out.push(beats[lo] + (at - lo) * (beats[lo + 1] - beats[lo]));
    }
  }
  return out;
}
