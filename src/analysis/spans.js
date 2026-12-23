// Group notes into chord spans (one per beat, merged while the harmony holds)
// and plan the audio chunks for note detection.
import { pc } from '../music/theory.js';
import { bassPc } from '../music/chords.js';
import { segmentChords } from './segment.js';

/** @typedef {import('../music/theory.js').Note} Note */

const MERGE_JACCARD = 0.8;
const MERGE_JACCARD_SAME_BASS = 0.65; // the bass holds: merge more readily
const MELODY_IN_HARMONY = 0.1; // the top line says little about where chords change
const THIN = 1; // this few pitch classes under the melody are not a chord
const BASS_TOP = 50; // a note struck below this is a bass note
const EARLY = 0.05; // s, a chord struck this much before the beat belongs to it
const FALLBACK_WINDOW = 0.5; // seconds, used when there are no beats
const SLIVER = 0.04; // a piece of a longer note shorter than this is ignored
const MIN_EDGE = 0.1; // a first or last interval shorter than this (or half a beat) joins its neighbour

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 1;
  let both = 0;
  for (const x of a) if (b.has(x)) both++;
  return both / (a.size + b.size - both);
}

/**
 * Notes overlapping [start, end), clipped to it so each counts with its
 * overlap duration. Slivers (under 40 ms of a note that carries on outside
 * the interval) are left out.
 */
function clip(notes, start, end, ampOf = (x) => x.amp) {
  const out = [];
  for (const x of notes) {
    const s = Math.max(x.start, start);
    const e = Math.min(x.end, end);
    const piece = x.start < start || x.end > end;
    if (e > s && !(piece && e - s < SLIVER)) out.push({ ...x, start: s, end: e, amp: ampOf(x) });
  }
  return out;
}

/** Whether a chord goes on: all its notes were already there. */
const same = (next, cur) => [...next].filter((p) => !cur.has(p)).length === 0;

function median(xs) {
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * One span per beat; adjacent beats merge while the pitch-class set is
 * unchanged (Jaccard >= 0.8 against the span so far, >= 0.65 while the bass
 * note stays). With no beats, fixed 0.5 s windows over the note range are
 * used instead. A first or last interval shorter than half a beat (or 0.1 s)
 * joins its neighbour.
 *
 * With `opts.top` (the notes of the top melody line), the harmony is judged
 * without them: a melody moving over a held chord does not split the span,
 * and each span also gets `naming` notes with the top line's amp times
 * `opts.topWeight` (default 0.3) for chord naming.
 * @param {Note[]} notes
 * @param {number[]} beats
 * With `opts.hold` as well (whole songs, not live), a chord goes on until
 * another is struck: fading notes, a bass on its own or a thinner restrike do
 * not start a span.
 * @param {{top?:Set<Note>, topWeight?:number, hold?:boolean}} [opts]
 * @returns {{start:number,end:number,notes:Note[],naming?:Note[]}[]}
 */
export function makeSpans(notes, beats, opts = {}) {
  const topWeight = opts.topWeight ?? 0.3;
  let top = opts.top ?? null;
  let under = top ? notes.filter((x) => !top.has(x)) : notes;
  // A line on its own (nothing under it) is judged as it is.
  if (!under.length) {
    top = null;
    under = notes;
  }
  if (!notes.length) return [];
  const first = Math.min(...notes.map((x) => x.start));
  const last = Math.max(...notes.map((x) => x.end));
  let bounds;
  if (beats.length) {
    bounds = beats.filter((b) => b < last);
    if (!bounds.length || bounds[0] > first) bounds.unshift(first);
  } else {
    bounds = [];
    for (let t = first; t < last - 1e-9; t += FALLBACK_WINDOW) bounds.push(t);
  }
  // A very short first or last interval (a note tail past the last beat, an
  // onset just before the first) joins its neighbour instead of making a span.
  const beatLen = beats.length > 1 ? median(beats.slice(1).map((b, i) => b - beats[i])) : FALLBACK_WINDOW;
  const minEdge = Math.max(MIN_EDGE, beatLen / 2);
  if (bounds.length > 1 && last - bounds.at(-1) < minEdge) bounds.pop();
  if (bounds.length > 1 && bounds[1] - bounds[0] < minEdge) bounds.splice(1, 1);
  bounds[0] = Math.max(0, bounds[0]); // a pickup can put the first beat before the recording
  bounds.push(last);

  const weigh = (x) => (top?.has(x) ? x.amp * topWeight : x.amp);
  const finish = ({ start, end }) => {
    const span = { start, end, notes: clip(notes, start, end) };
    if (top) span.naming = clip(notes, start, end, weigh);
    return span;
  };
  if (top && opts.hold) {
    const heard = notes.map((x) => ({ ...x, amp: top.has(x) ? x.amp * (opts.tune?.melody ?? MELODY_IN_HARMONY) : x.amp }));
    return segmentChords(heard, bounds, opts.tune).map(finish);
  }

  const beatsHeard = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const here = clip(under, bounds[i], bounds[i + 1]);
    const struck = under.filter((x) => x.start >= bounds[i] - EARLY && x.start < bounds[i + 1] - EARLY);
    beatsHeard.push({ start: bounds[i], end: bounds[i + 1], pcs: new Set(here.map((x) => pc(x.midi))), bass: bassPc(here), ownBass: struck.some((x) => x.midi < BASS_TOP), fresh: new Set(struck.map((x) => pc(x.midi))) });
  }

  const hold = top && opts.hold;
  const spans = [];
  let cur = null;
  beatsHeard.forEach(({ start, end, pcs, bass, ownBass, fresh }, i) => {
    // The easier merge is for a thinner restrike of the same chord. A new note
    // over the same bass can be a chord change (Cmaj9 to C9), so it is not eased.
    const nothingNew = cur && [...pcs].every((p) => cur.pcs.has(p));
    const thinner = nothingNew && bass !== null && bass === cur.bass;
    const need = thinner ? MERGE_JACCARD_SAME_BASS : MERGE_JACCARD;
    // Only the top line sounds here (with a top line given): the harmony holds.
    const melodyOnly = top && cur && !pcs.size;
    // A bass note on its own (stride, two-feel, walking) is not a chord yet: it
    // belongs to the chord struck on the next beat, unless that has its own bass
    // or is this same chord going on.
    let join = cur && (melodyOnly || jaccard(cur.pcs, pcs) >= need);
    // A chord struck over a new bass is a new chord, even with no new notes (Cmaj7 to Em).
    const moved = ownBass && fresh.size > THIN && bass !== cur?.bass;
    // A chord changes only where one is struck: notes that fade out are the same chord.
    // One note added to a held chord completes it.
    if (hold && cur && !moved && fresh.size <= 2 && [...fresh].every((p) => cur.pcs.has(p))) join = true;
    if (hold && cur && fresh.size === 1 && bass === cur.bass && [...cur.pcs].every((p) => pcs.has(p))) join = true;
    if (hold && cur && !join) {
      if (cur.pcs.size <= THIN) join = pcs.size > THIN && cur.beats === 1;
      else if (pcs.size <= THIN) {
        const next = beatsHeard[i + 1];
        join = !next || next.pcs.size <= THIN || next.ownBass || nothingNew || same(next.pcs, cur.pcs);
      } else join = !moved && nothingNew && pcs.size > THIN && pcs.size + 1 >= cur.pcs.size;
    }
    if (join) {
      cur.end = end;
      cur.beats++;
      for (const p of pcs) cur.pcs.add(p);
    } else {
      cur = { start, end, pcs: new Set(pcs), bass, beats: 1 };
      spans.push(cur);
    }
  });
  return spans.map(({ start, end }) => {
    const span = { start, end, notes: clip(notes, start, end) };
    if (top) span.naming = clip(notes, start, end, (x) => (top.has(x) ? x.amp * topWeight : x.amp));
    return span;
  });
}

/**
 * Chunks of audio for note detection: `chunk` seconds each plus `overlap`
 * seconds into the next, covering 0..durationSec.
 * @returns {{start:number,end:number}[]}
 */
export function planChunks(durationSec, chunk = 30, overlap = 2) {
  const out = [];
  if (!(durationSec > 0)) return out;
  let start = 0;
  do {
    out.push({ start, end: Math.min(start + chunk + overlap, durationSec) });
    start += chunk;
  } while (start + overlap < durationSec);
  return out;
}
