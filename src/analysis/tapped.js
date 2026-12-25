// The beat as somebody tapped it along with the recording. A finger comes late, now and then twice or not at all, and a
// wireless loudspeaker later still. The notes tell what was meant.
import { squareOff } from './bars.js';

/** @typedef {import('../music/theory.js').Note} Note */

const TWICE = 0.45; // of a beat: two taps closer than that are one
const AROUND = 4; // beats on both sides that tell how long a beat is here
const SOONEST = -0.12; // s that all taps may come before the notes
const LATEST = 0.34; // or after them
const USUAL = 0.04; // s
const DOUBT = 0.13; // how far from usual it often is
const SHARP = 0.03; // s: a tap this close to a note hits it
const FAR = 0.13; // s from a tap to the note that was meant, at most
const PART = 0.22; // of a beat, the same
const BASS = 55; // G3
const ONE = 2.5; // how much more a new bass note says where a bar begins
const JOINS = 0.25; // of a beat: so well the beats that were found must fit to go on beside the tapped ones
export const FEWEST = 4; // taps

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const nearest = (sorted, t) => {
  let [low, high] = [0, sorted.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] < t) low = middle + 1;
    else high = middle;
  }
  return low; // the first one that is not before t
};

/** How long a beat is around each of these. */
function lengths(beats) {
  const gaps = beats.slice(1).map((t, i) => t - beats[i]);
  return beats.map((_, i) => median(gaps.slice(Math.max(0, i - AROUND), i + AROUND)));
}

/** One tap for each beat: without the double ones, and with those that are missing. */
function everyBeat(taps) {
  const sorted = [...taps].sort((a, b) => a - b);
  let usual = median(sorted.slice(1).map((t, i) => t - sorted[i]));
  const once = sorted.filter((t, i) => !i || t - sorted[i - 1] > TWICE * usual);
  if (once.length < 2) return once;
  const long = lengths(once);
  return once.flatMap((t, i) => {
    if (i === once.length - 1) return [t];
    const n = Math.max(1, Math.round((once[i + 1] - t) / long[i]));
    return Array.from({ length: n }, (_, k) => t + (k * (once[i + 1] - t)) / n);
  });
}

/** What is struck together, and how much it says about the beat; bass: whether a new low note is in it. */
function strikesOf(notes) {
  const out = [];
  let low = null;
  for (const x of [...notes].sort((a, b) => a.start - b.start)) {
    const weight = (x.amp ?? 0.6) * (x.midi < BASS ? 1.6 : 1);
    if (!out.length || x.start - out.at(-1).t >= SHARP) out.push({ t: x.start, weight: 0, bass: false });
    out.at(-1).weight += weight;
    if (x.midi < BASS) {
      if (x.midi % 12 !== low) out.at(-1).bass = true;
      low = x.midi % 12;
    }
  }
  return out.map(({ t, weight, bass }) => ({ t, bass, weight: Math.min(3, Math.sqrt(weight)) }));
}

/** How late all taps are, in seconds. The first one is a beat 1. */
function lateness(beats, strikes, perBar) {
  const times = strikes.map((s) => s.t);
  let best = { score: -Infinity, late: 0 };
  for (let late = SOONEST; late <= LATEST; late += 0.005) {
    let score = 0;
    beats.forEach((beat, b) => {
      const t = beat - late;
      const one = b % perBar === 0;
      let most = 0;
      for (let i = nearest(times, t - 3 * SHARP); i < times.length && times[i] < t + 3 * SHARP; i++) {
        most = Math.max(most, (strikes[i].weight + (one && strikes[i].bass ? ONE : 0)) * Math.exp(-(((times[i] - t) / SHARP) ** 2)));
      }
      score += most;
    });
    score -= (beats.length * ((late - USUAL) / DOUBT) ** 2) / 8;
    if (score > best.score) best = { score, late };
  }
  return best.late;
}

/** Each beat on the note that is struck there; where none is, between its neighbours and where it was tapped. */
function onNotes(beats, strikes) {
  const times = strikes.map((s) => s.t);
  const long = lengths(beats);
  const found = beats.map((t, b) => {
    const wide = Math.min(FAR, PART * long[b]);
    let best = null;
    let most = 0;
    for (let i = nearest(times, t - wide); i < times.length && times[i] <= t + wide; i++) {
      const score = strikes[i].weight * (1 - ((times[i] - t) / wide) ** 2);
      if (score > most) [best, most] = [times[i], score];
    }
    return best;
  });
  return beats.map((t, b) => {
    if (found[b] !== null) return found[b];
    const [before, after] = [found[b - 1] ?? null, found[b + 1] ?? null];
    return before !== null && after !== null ? (t + (before + after) / 2) / 2 : t;
  });
}

/** On from the last beat at the same pace, on the notes where they are, until `end`. @param {number} by 1, or -1 for back from the first */
function goOn(from, long, strikes, end, by) {
  const out = [];
  let step = long;
  for (let t = from + by * step; by * (end - t) > 0; t += by * step) {
    const near = strikes.filter((s) => Math.abs(s.t - t) < Math.min(FAR, PART * step));
    if (near.length) {
      const hit = near.reduce((a, b) => (b.weight - Math.abs(b.t - t) / step > a.weight - Math.abs(a.t - t) / step ? b : a)).t;
      step = 0.8 * step + 0.2 * Math.abs(hit - (out.at(-1) ?? from));
      t = hit;
    }
    out.push(t);
  }
  return out;
}

/**
 * The beats and bars of a song after somebody tapped along, all of it or the part where the beat was wrong. The first tap
 * is a beat 1. Before and after the tapped part the beats that were found go on, where they fit.
 * @param {number[]} taps seconds in the song
 * @param {Note[]} notes
 * @param {{beats:number[], bar?:{perBar:number, first:number}}} found
 * @returns {{beats:number[], bar:{perBar:number, first:number, found?:any}, bpm:number}|null} null: too few taps
 */
export function tappedBeats(taps, notes, found) {
  const tapped = everyBeat(taps);
  if (tapped.length < FEWEST || !notes.length) return null;
  const strikes = strikesOf(notes);
  const perBar = found.bar?.perBar ?? 4;
  const late = lateness(tapped, strikes, perBar);
  const mine = onNotes(tapped.map((t) => t - late), strikes);
  const long = lengths(mine);
  const [firstNote, lastNote] = [strikes[0].t, Math.max(...notes.map((x) => x.end))];

  const before = found.beats.filter((t) => t < mine[0] - long[0] / 2);
  const fitsBefore = before.length && Math.abs(mine[0] - before.at(-1) - long[0]) < JOINS * long[0];
  const early = fitsBefore ? before : goOn(mine[0], long[0], strikes, firstNote - long[0] / 2, -1).reverse();
  const after = found.beats.filter((t) => t > mine.at(-1) + long.at(-1) / 2);
  const fitsAfter = after.length && Math.abs(after[0] - mine.at(-1) - long.at(-1)) < JOINS * long.at(-1);
  const rest = fitsAfter ? after : goOn(mine.at(-1), long.at(-1), strikes, lastNote, 1);
  const beats = [...early, ...mine, ...rest];

  // Bars: as they were found before the first tap, and from there on one after the other.
  const one = early.length;
  const starts = [];
  if (fitsBefore && found.bar) for (let b = found.bar.first; b < one; b += perBar) if (b >= 0) starts.push(b);
  if (!fitsBefore) for (let b = one % perBar; b < one; b += perBar) starts.push(b);
  for (let b = one; b < beats.length; b += perBar) starts.push(b);
  const even = squareOff(beats, starts, strikes.map((s) => s.t), perBar);
  return { beats: even.beats, bar: { perBar, first: even.first, found: even.found }, bpm: 60 / median(mine.slice(1).map((t, i) => t - mine[i])) };
}
