// Group notes into chord spans (one per beat, merged while the harmony holds)
// and plan the audio chunks for note detection.
import { pc } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Note} Note */

const MERGE_JACCARD = 0.8;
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
function clip(notes, start, end) {
  const out = [];
  for (const x of notes) {
    const s = Math.max(x.start, start);
    const e = Math.min(x.end, end);
    const piece = x.start < start || x.end > end;
    if (e > s && !(piece && e - s < SLIVER)) out.push({ ...x, start: s, end: e });
  }
  return out;
}

function median(xs) {
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * One span per beat; adjacent beats merge while the pitch-class set is
 * unchanged (Jaccard >= 0.8 against the span so far). With no beats, fixed
 * 0.5 s windows over the note range are used instead. A first or last
 * interval shorter than half a beat (or 0.1 s) joins its neighbour.
 * @param {Note[]} notes
 * @param {number[]} beats
 * @returns {{start:number,end:number,notes:Note[]}[]}
 */
export function makeSpans(notes, beats) {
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
  bounds.push(last);

  const spans = [];
  let cur = null;
  for (let i = 0; i + 1 < bounds.length; i++) {
    const start = bounds[i];
    const end = bounds[i + 1];
    const pcs = new Set(clip(notes, start, end).map((x) => pc(x.midi)));
    if (cur && jaccard(cur.pcs, pcs) >= MERGE_JACCARD) {
      cur.end = end;
      for (const p of pcs) cur.pcs.add(p);
    } else {
      cur = { start, end, pcs };
      spans.push(cur);
    }
  }
  return spans.map(({ start, end }) => ({ start, end, notes: clip(notes, start, end) }));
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
