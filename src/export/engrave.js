// Turn an arrangement into clean notation: which beat and bar each note falls
// on, one rhythm per hand where possible, and rests only where the player
// really stops. 12 divisions per quarter, in 4/4 or, for a waltz, 3/4.

import { DIVISIONS, beatClock, offbeat, snapper } from '../analysis/rhythm.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */
/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {{startDiv:number, durDiv:number, notes:{midi:number,amp:number}[]}} Event */

export { DIVISIONS };
export const MEASURE = 4 * DIVISIONS; // a bar of 4/4
const HALF = 2 * DIVISIONS;

const SAME_STRIKE = 0.035; // s, notes this close are one chord
const LH_REACH = 5; // a chord stays in one hand if it goes at most this far over the split
const DOWNBEAT_LEAD = 1.15; // how much better another beat 1 must fit to move the barlines
const WALTZ_LEAD = 1.4; // how much better bars of three must fit than bars of four
const WALTZ_SHARE = 0.6; // this much of the changes and bass notes must be on beat 1
const WALTZ_CHANGES = 4; // chord changes needed to tell

/** Starts grouped into strikes: [{pos (beats), notes}] in time order. */
function strikes(notes, clock) {
  const out = [];
  for (const x of [...notes].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && x.start - last.t < SAME_STRIKE) last.notes.push(x);
    else out.push({ t: x.start, pos: clock(x.start), notes: [x] });
  }
  return out;
}

/**
 * How many beats a bar has (4, or 3 in a waltz) and which beat is the first
 * beat 1: where chords change and the bass plays.
 * @returns {{perBar:number, first:number}}
 */
function barlines(arr, clock) {
  const votes = [];
  let changes = 0;
  const vote = (t, w) => {
    const b = Math.round(clock(t));
    if (Math.abs(clock(t) - b) > 0.3) return false;
    votes.push([b, w]);
    return true;
  };
  let prev = '';
  for (const s of arr.chords) {
    if (s.chord.symbol !== '' && s.chord.symbol !== prev && vote(s.start, 1)) changes++;
    prev = s.chord.symbol;
  }
  for (const x of arr.bass) vote(x.start, 0.3 * Math.min(1, x.end - x.start));
  // Votes per beat of the bar; `half` is what the beat two later counts for.
  const fit = (n, half = 0) => {
    const out = Array(n).fill(0);
    for (const [b, w] of votes) {
      for (let k = 0; k < n; k++) {
        const d = (((b - k) % n) + n) % n;
        if (d === 0) out[k] += w;
        else if (d === 2) out[k] += w * half;
      }
    }
    return out;
  };
  const three = fit(3);
  const onOne = Math.max(...three);
  const waltz = changes >= WALTZ_CHANGES && onOne > WALTZ_LEAD * Math.max(...fit(4)) && onOne >= WALTZ_SHARE * votes.reduce((a, [, w]) => a + w, 0);
  const beats = waltz ? three : fit(4, 0.5);
  const k = beats.indexOf(Math.max(...beats));
  return { perBar: beats.length, first: beats[k] > DOWNBEAT_LEAD * beats[0] ? k : 0 };
}

/**
 * One voice as events that never overlap. A chord rings until the next one:
 * a gap shorter than a beat is not written as a rest, and a note that stops
 * earlier is written to the end of a beat. maxGap = the longest gap to close.
 * @returns {Event[]}
 */
function toEvents(groups, clock, shift, maxGap = DIVISIONS - 1) {
  const byDiv = new Map();
  for (const { div, notes } of groups) {
    const e = byDiv.get(div) ?? { startDiv: div, notes: new Map(), end: 0 };
    for (const x of notes) {
      const have = e.notes.get(x.midi);
      e.notes.set(x.midi, { midi: x.midi, amp: Math.max(x.amp ?? 1, have?.amp ?? 0) });
      e.end = Math.max(e.end, clock(x.end) * DIVISIONS + shift);
    }
    byDiv.set(div, e);
  }
  const list = [...byDiv.values()].sort((a, b) => a.startDiv - b.startDiv);
  return list.map((e, i) => {
    const next = list[i + 1]?.startDiv ?? Infinity;
    // Written to the nearest beat after it starts; a short last stub is dropped.
    const beat = Math.round(e.end / DIVISIONS) * DIVISIONS;
    let end = beat > e.startDiv ? beat : (Math.floor(e.startDiv / DIVISIONS) + 1) * DIVISIONS;
    if (next - end <= maxGap || end > next) end = next;
    return { startDiv: e.startDiv, durDiv: end - e.startDiv, notes: [...e.notes.values()].sort((a, b) => a.midi - b.midi) };
  });
}

/**
 * Drop strikes that only repeat a small part of the chord just before them:
 * the model hears a fading chord again, the player did not restrike it.
 */
function wholeStrikes(groups) {
  const out = [];
  for (const g of groups) {
    const prev = out.at(-1);
    const had = prev && new Set(prev.notes.map((x) => x.midi));
    if (prev && g.pos - prev.pos <= 2 && g.notes.length * 2 <= prev.notes.length && g.notes.every((x) => had.has(x.midi))) {
      prev.notes = [...prev.notes, ...g.notes];
      continue;
    }
    out.push({ ...g });
  }
  return out;
}

/** Cut accompaniment that rings only a beat or less into the next bar. */
function cutAtBars(events, measure) {
  for (const e of events) {
    const bar = (Math.floor(e.startDiv / measure) + 1) * measure;
    const over = e.startDiv + e.durDiv - bar;
    if (over > 0 && over <= DIVISIONS && bar - e.startDiv >= DIVISIONS) e.durDiv = bar - e.startDiv;
  }
  return events;
}

/** An offbeat chord stops at the middle of the bar rather than being tied a little past it. */
function plainOffbeats(events, measure) {
  for (const e of events) {
    if (e.startDiv % DIVISIONS === 0) continue;
    const bar = Math.floor(e.startDiv / measure) * measure;
    const mid = bar + Math.min(measure, (Math.floor((e.startDiv - bar) / HALF) + 1) * HALF);
    const over = e.startDiv + e.durDiv - mid;
    if (over > 0 && over < DIVISIONS && mid - e.startDiv >= DIVISIONS) e.durDiv = mid - e.startDiv;
  }
  return events;
}

/**
 * Give the bass and the chords of the left hand one shared rhythm when they
 * take turns (stride, two-feel): the bass is let go when the chord comes, unless it is
 * really held under it.
 */
function takeTurns(bass, chords, heldTo) {
  for (const b of bass) {
    const next = chords.find((c) => c.startDiv > b.startDiv);
    if (!next || next.startDiv >= b.startDiv + b.durDiv || next.startDiv - b.startDiv < DIVISIONS) continue;
    if (heldTo(b) - next.startDiv <= DIVISIONS) b.durDiv = next.startDiv - b.startDiv;
  }
}

/** Chords ring on while the bass under them does, up to the next chord of that hand. */
function ringWith(chords, bass) {
  chords.forEach((c, i) => {
    const under = bass.findLast((b) => b.startDiv <= c.startDiv && b.startDiv + b.durDiv > c.startDiv);
    if (!under) return;
    const end = Math.min(chords[i + 1]?.startDiv ?? Infinity, under.startDiv + under.durDiv);
    if (end > c.startDiv + c.durDiv) c.durDiv = end - c.startDiv;
  });
  for (const b of bass) {
    const with_ = chords.find((c) => c.startDiv === b.startDiv);
    const next = Math.min(...bass.filter((x) => x.startDiv > b.startDiv).map((x) => x.startDiv));
    if (with_ && with_.durDiv > b.durDiv) b.durDiv = Math.min(with_.durDiv, next - b.startDiv);
  }
}

/** Join two voices bar by bar wherever they never sound against each other. */
function joinVoices(main, other, bars, measure) {
  const a = [];
  const b = [];
  const barOf = (e) => Math.floor(e.startDiv / measure);
  const endBar = (e) => Math.floor((e.startDiv + e.durDiv - 1) / measure);
  const crosses = (list, m) => list.some((e) => barOf(e) < m && endBar(e) >= m);
  let joined = true;
  for (let m = 0; m < bars; m++) {
    const x = main.filter((e) => barOf(e) === m);
    const y = other.filter((e) => barOf(e) === m);
    const clash = x.some((p) => y.some((q) => {
      const same = p.startDiv === q.startDiv && p.durDiv === q.durDiv;
      return !same && p.startDiv < q.startDiv + q.durDiv && q.startDiv < p.startDiv + p.durDiv;
    }));
    // A chord that rings into later bars must not meet the main voice there.
    const ringsOn = y.some((q) => endBar(q) > m && main.some((p) => barOf(p) > m && p.startDiv < q.startDiv + q.durDiv));
    // A note tied in from the last bar must stay in its voice.
    joined = !clash && !ringsOn && !crosses(other, m) && !(y.length && crosses(main, m) && main.some((p) => barOf(p) < m && endBar(p) >= m && y.some((q) => q.startDiv < p.startDiv + p.durDiv)));
    if (!joined) {
      a.push(...x);
      b.push(...y);
      continue;
    }
    const at = new Map(x.map((e) => [e.startDiv, { ...e, notes: [...e.notes] }]));
    for (const e of y) {
      const have = at.get(e.startDiv);
      if (have) have.notes = [...have.notes, ...e.notes.filter((n) => !have.notes.some((q) => q.midi === n.midi))].sort((p, q) => p.midi - q.midi);
      else at.set(e.startDiv, e);
    }
    a.push(...[...at.values()].sort((p, q) => p.startDiv - q.startDiv));
  }
  return [a, b];
}

/** Rest of less than a beat inside a joined voice: let the note before ring on. */
function closeGaps(events) {
  events.forEach((e, i) => {
    const next = events[i + 1]?.startDiv;
    const end = e.startDiv + e.durDiv;
    if (e.startDiv % DIVISIONS === 0 && next !== undefined && next > end && next - end < DIVISIONS) e.durDiv = next - e.startDiv;
  });
  return events;
}

/**
 * The arrangement as written music. Voices: 1 = melody and 2 = chords in the
 * right hand, 5 = bass and 6 = chords in the left hand. Voices 2 and 6 are
 * only used where the hand really plays two rhythms at once.
 * @param {Arrangement} arr
 * @returns {{voices:Record<1|2|5|6, Event[]>, chords:{div:number, span:import('../music/theory.js').ChordSpan}[], tune:Event[], measures:number, measure:number, swing:boolean}} measure = divisions in a bar; tune = the melody alone
 */
export function engrave(arr) {
  const all = [...arr.melody, ...arr.voicing, ...arr.bass];
  const named = arr.chords.filter((s) => s.chord.symbol !== '');
  const starts = [...all, ...named].map((x) => x.start);
  if (!starts.length) return { voices: { 1: [], 2: [], 5: [], 6: [] }, tune: [], chords: [], measures: 1, measure: MEASURE, swing: false };
  const clock = beatClock(arr.beats, arr.bpm || 120, Math.min(...starts));

  const groups = { melody: strikes(arr.melody, clock), voicing: wholeStrikes(strikes(arr.voicing, clock)), bass: strikes(arr.bass, clock) };
  // Notes of different voices struck together share one position.
  const lined = Object.values(groups).flat().sort((a, b) => a.t - b.t);
  let lead = null;
  for (const g of lined) {
    if (lead && g.t - lead.t < SAME_STRIKE) g.pos = lead.pos;
    else lead = g;
  }
  const positions = lined.map((g) => g.pos);
  const off = offbeat(positions);
  const { snap } = snapper(positions, off);

  // Bar 1 starts on beat 1; notes before it are a pickup in a bar of their own.
  const { perBar, first } = barlines(arr, clock);
  const measure = perBar * DIVISIONS;
  const k = first * DIVISIONS;
  const firstDiv = Math.min(...positions.map((p) => snap.get(p)), ...named.map((s) => Math.round(clock(s.start)) * DIVISIONS));
  const shift = -(k + Math.floor((firstDiv - k) / measure) * measure);
  const placed = (list) => list.map((g) => ({ div: snap.get(g.pos) + shift, notes: g.notes }));

  const melody = toEvents(placed(groups.melody), clock, shift, DIVISIONS);
  const bass = cutAtBars(toEvents(placed(groups.bass), clock, shift), measure);
  // A chord goes to one hand when it fits there, else it is divided at the split.
  const right = [];
  const left = [];
  for (const g of placed(groups.voicing)) {
    const ms = g.notes.map((x) => x.midi);
    if (Math.max(...ms) <= arr.split + LH_REACH && Math.min(...ms) < arr.split) left.push(g);
    else if (Math.min(...ms) >= arr.split - LH_REACH) right.push(g);
    else {
      left.push({ ...g, notes: g.notes.filter((x) => x.midi < arr.split) });
      right.push({ ...g, notes: g.notes.filter((x) => x.midi >= arr.split) });
    }
  }
  const rh = cutAtBars(toEvents(right, clock, shift), measure);
  const lh = cutAtBars(toEvents(left, clock, shift), measure);

  const bassEnds = new Map();
  for (const g of placed(groups.bass)) bassEnds.set(g.div, Math.max(bassEnds.get(g.div) ?? 0, ...g.notes.map((x) => clock(x.end) * DIVISIONS + shift)));
  takeTurns(bass, lh, (e) => bassEnds.get(e.startDiv) ?? 0);
  ringWith(lh, bass);
  ringWith(rh, bass);

  plainOffbeats(lh, measure);
  plainOffbeats(rh, measure);

  // No extra bar for the last chord dying away.
  const written = [...melody, ...rh, ...bass, ...lh];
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
  const measures = Math.max(1, Math.ceil(Math.max(0, ...ends, ...chords.map((c) => c.div + 1)) / measure));

  const tune = closeGaps(melody.map((e) => ({ ...e }))); // before chords join its voice
  const [v1, v2] = joinVoices(melody, rh, measures, measure);
  const [v5, v6] = joinVoices(bass, lh, measures, measure);
  return { voices: { 1: closeGaps(v1), 2: v2, 5: closeGaps(v5), 6: v6 }, tune, chords, measures, measure, swing: off > 0.5 };
}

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
