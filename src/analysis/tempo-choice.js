// Is it 65 or 130 beats a minute? Both fit the same notes. What decides is how
// it reads: how many beats each chord lasts, how the bass moves and which note
// values come out. The weights were fitted on 399 generated songs with known
// tempo (96% right in cross-checks, 84% without the chords).
import { reading } from './tempo.js';

/** @typedef {import('../music/theory.js').Note} Note */

const RATIOS = [1, 1 / 2, 2, 3 / 2, 2 / 3];
const MIN_BPM = 45;
const MAX_BPM = 230;
const CENTER = 110;
const TOGETHER = 0.05; // s
const BASS_TOP = 50;

// [beats, tolerance, weight]
const CHORD_LENGTHS = [[1, 0.3, -1.57], [2, 0.3, 0.51], [3, 0.3, 1.91], [4, 0.4, 1.53], [6, 0.4, -0.77], [8, 0.6, 1.81]];
// How long a typical chord (the median) is: [beats, weight].
const TYPICAL = [[1, -0.65], [2, 0.88], [3, -0.2], [4, 0.63], [6, 0.17], [8, 0.08]];
const LONGER = 8.6;
const CHORD_LONGER = -0.3;
const CHORD_OFF = -1.23; // not a whole number of beats
const NOTE_GAPS = [[1 / 4, 0.05, -4.57], [1 / 3, 0.0667, 4], [1 / 2, 0.1, 3.83], [1, 0.2, 1.8], [2, 0.4, -1.9]];
const BASS_GAPS = [[1 / 2, 0.1, 1.06], [1, 0.2, 0.07], [2, 0.4, 1.04], [4, 0.8, 1.45]];
const COST = -1.27; // per second, see reading()
const EMPTY = -1.02;
const FAR = -1.15; // per squared octave from CENTER
const FAST = 0.19; // per octave above it

const gaps = (times) => times.slice(1).map((t, i) => t - times[i]);
function onsets(notes) {
  const starts = notes.map((x) => x.start).sort((a, b) => a - b);
  return starts.filter((t, i) => !i || t - starts[i - 1] > TOGETHER);
}
const share = (list, test) => (list.length ? list.filter(test).length / list.length : 0);
const weigh = (lengths, table) => table.reduce((sum, [beats, off, weight]) => sum + weight * share(lengths, (x) => Math.abs(x - beats) < off), 0);

/** What the length of a typical chord says. */
function typical(chords) {
  const middle = [...chords].sort((a, b) => a - b)[chords.length >> 1];
  return TYPICAL.reduce((sum, [beats, weight]) => sum + (Math.abs(middle / beats - 1) < 0.12 ? weight : 0), 0);
}

/**
 * The tempo that reads best among `bpm`, its half, its double and the three-against-two ones.
 * @param {Note[]} notes
 * @param {number} bpm
 * @param {number[]} chordStarts when each chord starts, in seconds
 */
export function chooseTempo(notes, bpm, chordStarts) {
  if (chordStarts.length < 3) return bpm;
  const seconds = Math.max(...notes.map((x) => x.end)) - chordStarts[0];
  const all = { chords: gaps(chordStarts), notes: gaps(onsets(notes)), bass: gaps(onsets(notes.filter((x) => x.midi < BASS_TOP))) };
  const score = (v) => {
    const inBeats = (list) => list.map((s) => (s * v) / 60);
    const chords = inBeats(all.chords);
    const { cost, empty } = reading(notes, v);
    return (
      (COST * cost + EMPTY * empty) / seconds + FAR * Math.log2(v / CENTER) ** 2 + FAST * Math.log2(v / CENTER) + typical(chords) +
      weigh(chords, CHORD_LENGTHS) + CHORD_LONGER * share(chords, (x) => x > LONGER) + CHORD_OFF * share(chords, (x) => Math.abs(x - Math.round(x)) > 0.3) +
      weigh(inBeats(all.notes), NOTE_GAPS) + weigh(inBeats(all.bass), BASS_GAPS)
    );
  };
  const options = RATIOS.map((r) => bpm * r).filter((v) => v === bpm || (v >= MIN_BPM && v <= MAX_BPM));
  const scores = options.map(score);
  return options[scores.indexOf(Math.max(...scores))];
}
