// What has been heard so far while listening. Every couple of seconds the
// newest 16 seconds are heard again: recent notes and chords are corrected as
// the music goes on, older ones stay as they are.
import { estimateTempo } from '../analysis/tempo.js';
import { trackBeats } from '../analysis/beats.js';
import { readChords } from '../music/read-chords.js';

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {import('../music/theory.js').ChordSpan} ChordSpan */

const SETTLED = 9; // s after which a note is not heard again
const SAME = 0.1; // s
const LOOK_BACK = 24; // s of notes the chords are read from
const KEEP_AFTER = 6; // s into that, where chords are corrected from
const LAG = 0.3; // s, a chord needs this long to be known
const STEP = 0.5; // s between beats while the tempo is unknown
const JOIN = 0.15; // s

/** Beats of the music so far; evenly spaced ones while there is too little to tell. */
function beatsOf(notes, now) {
  const { bpm, beats } = estimateTempo(notes);
  if (beats.length > 2) return trackBeats(notes, bpm);
  const first = Math.min(...notes.map((x) => x.start));
  return Array.from({ length: Math.ceil((now - first) / STEP) + 1 }, (_, i) => first + i * STEP);
}

/**
 * @typedef {{keep:number, chart:ChordSpan[], current:ChordSpan|null}} Heard the first `keep` chords of the
 *   chart stay as they were, `chart` holds the ones after them; current = the chord that sounds now
 */

/** @param {any} net the chord network */
export function createLive(net) {
  /** @type {Note[]} */ let notes = [];
  /** @type {ChordSpan[]} */ let chart = [];
  return {
    /** Every note heard so far. */
    get notes() {
      return notes;
    },
    /**
     * @param {Note[]} fresh what the newest window holds, in seconds of the recording
     * @param {number} from where the window starts
     * @param {number} now where it ends
     * @returns {Heard}
     */
    hear(fresh, from, now) {
      const cut = Math.max(from > 0 ? from + 1 : 0, now - SETTLED);
      const again = (x) => fresh.find((y) => y.midi === x.midi && Math.abs(y.start - x.start) < SAME);
      const old = notes.filter((x) => x.start < cut).map((x) => (x.start < from - 1 ? x : again(x) ?? x));
      const known = new Set(old);
      notes = [...old, ...fresh.filter((x) => x.start >= cut && !known.has(x))].sort((a, b) => a.start - b.start);
      const back = notes.filter((x) => x.end > now - LOOK_BACK && x.start < now);
      if (!back.length) return { keep: chart.length, chart: [], current: null };
      const { chords } = readChords(back, beatsOf(back, now), net, [], { quick: true });
      const start = Math.max(0, now - LOOK_BACK) + (now > LOOK_BACK ? KEEP_AFTER : 0);
      const out = chart.filter((s) => s.start < start);
      const keep = Math.max(0, out.length - 1); // the last of them may be cut or go on
      if (out.length) out[keep] = { ...out[keep], end: Math.min(out[keep].end, start) };
      for (const s of chords) {
        if (s.end <= start || s.start >= now) continue;
        const last = out.at(-1);
        if (last && last.chord.symbol === s.chord.symbol && s.start - last.end < JOIN) {
          last.notes = [...last.notes, ...s.notes.filter((x) => x.start >= last.end - 1e-6)];
          last.end = Math.min(s.end, now);
        } else if (s.start >= start || !last) out.push({ ...s, start: Math.max(s.start, last?.end ?? 0), end: Math.min(s.end, now) });
        else out.push({ ...s, start: last.end, end: Math.min(s.end, now) });
      }
      chart = [...out.slice(0, keep), ...out.slice(keep).filter((s) => s.end - s.start > 0.05)];
      const at = now - LAG;
      return { keep, chart: chart.slice(keep), current: chart.find((s) => s.start <= at && at < s.end) ?? chart.at(-1) ?? null };
    },
  };
}
