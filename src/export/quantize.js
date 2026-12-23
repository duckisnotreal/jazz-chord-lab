// Grid quantisation for export: 12 divisions per quarter, each time snapped
// to the nearer of the eighth grid (6) or the triplet-eighth grid (4).

/** @typedef {import('../music/theory.js').Note} Note */

export const DIVISIONS = 12; // per quarter note
export const MEASURE = 4 * DIVISIONS; // 4/4
const EIGHTH = 6;
const TRIPLET = 4;
const MIN_DUR = 3;
// The beat tracker can put beats[0] a little after the first onset; notes up
// to a quarter beat early still belong to that beat.
const ON_BEAT_TOLERANCE = 0.25;

/** Snap a position in divisions to the nearer grid; on a tie the eighth grid wins. */
export function snapDiv(d) {
  const e = Math.round(d / EIGHTH) * EIGHTH;
  const t = Math.round(d / TRIPLET) * TRIPLET;
  return Math.abs(t - d) < Math.abs(e - d) ? t : e;
}

/**
 * Time zero of the grid: the first beat, or else the earliest note. When a
 * note starts before the first beat, the grid moves back by whole beats so
 * that note is kept and the beat grid stays where it is. A note less than
 * ON_BEAT_TOLERANCE beats early is timing jitter: it counts as on the beat.
 * @param {number[]} starts note start times (s)
 * @param {number} bpm
 * @param {number[]} beats
 */
export function gridOrigin(starts, bpm, beats) {
  const earliest = starts.length ? Math.min(...starts) : 0;
  if (!beats?.length) return earliest;
  const beat = 60 / bpm;
  const back = Math.max(0, Math.ceil((beats[0] - earliest) / beat - ON_BEAT_TOLERANCE));
  return beats[0] - back * beat;
}

/** Seconds to (unsnapped) divisions from the origin. */
const toDiv = (t, origin, bpm) => ((t - origin) * bpm * DIVISIONS) / 60;

/**
 * Quantise notes to the export grid.
 * @param {Note[]} notes
 * @param {number} bpm
 * @param {number[]} beats
 * @param {number} [origin] time zero in seconds (default: gridOrigin of these notes)
 * @returns {{midi:number,startDiv:number,durDiv:number}[]} in input order
 */
export function quantize(notes, bpm, beats, origin) {
  const t0 = origin ?? gridOrigin(notes.map((x) => x.start), bpm, beats);
  return notes.map((x) => {
    const startDiv = Math.max(0, snapDiv(toDiv(x.start, t0, bpm)));
    const end = snapDiv(toDiv(x.end, t0, bpm));
    return { midi: x.midi, startDiv, durDiv: Math.max(MIN_DUR, end - startDiv) };
  });
}

/** Snap a single time (s) to the grid, in divisions (at least 0). */
export function quantizeTime(t, bpm, origin) {
  return Math.max(0, snapDiv(toDiv(t, origin, bpm)));
}

/**
 * The whole arrangement on one grid, split into the four score voices:
 * 1 = melody, 2 = right-hand voicing (>= split), 5 = bass, 6 = left-hand voicing.
 * Chord spans are snapped by their start.
 * @param {import('../music/theory.js').Arrangement} arr
 */
export function arrangementGrid(arr) {
  const all = [...arr.melody, ...arr.voicing, ...arr.bass];
  const origin = gridOrigin(all.map((x) => x.start), arr.bpm, arr.beats);
  const q = (notes) => quantize(notes, arr.bpm, arr.beats, origin).map((x, i) => ({ ...x, amp: notes[i].amp }));
  const voices = {
    1: q(arr.melody),
    2: q(arr.voicing.filter((x) => x.midi >= arr.split)),
    5: q(arr.bass),
    6: q(arr.voicing.filter((x) => x.midi < arr.split)),
  };
  const chords = arr.chords
    .filter((s) => s.chord.symbol !== '')
    .map((s) => ({ div: quantizeTime(s.start, arr.bpm, origin), span: s }));
  return { origin, voices, chords };
}
