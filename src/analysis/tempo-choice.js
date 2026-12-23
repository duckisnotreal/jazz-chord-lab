// Is it 65 or 130 beats a minute? Both fit the same notes. What decides is how
// it reads: how long each chord lasts, how the bass moves, which note values
// come out and where in the beat they fall. A very small network weighs these
// clues. On songs it was not fitted on it is right for 96% of the jazz songs, 99%
// of the jazz ballads, the waltzes and swing with two chords a bar, 86% of the pop
// performances, 89% of plain tunes and 99% of slow pop ballads. Where two tempos
// write the same notes equally well, the one that is more common for such music
// wins: a ballad at 72, a plain tune at 104.
import { reading } from './tempo.js';
import { BIAS, OUT, WEIGHTS } from './tempo-weights.js';

/** @typedef {import('../music/theory.js').Note} Note */

const RATIOS = [1, 1 / 2, 2, 3 / 2, 2 / 3];
const MIN_BPM = 45;
const MAX_BPM = 230;
const CENTER = 100;
const TOGETHER = 0.05; // s
const BASS_TOP = 50;
const SLOTS = 12; // places in a beat
const EARLY = 0.02; // s
const STRUCK = 0.06; // s, notes of one chord

const gaps = (times) => times.slice(1).map((t, i) => t - times[i]);
function onsets(notes) {
  const starts = notes.map((x) => x.start).sort((a, b) => a - b);
  return starts.filter((t, i) => !i || t - starts[i - 1] > TOGETHER);
}
const share = (list, test) => (list.length ? list.filter(test).length / list.length : 0);
const around = (list, beats, off) => share(list, (x) => Math.abs(x - beats) < off);
const is = (test) => (test ? 1 : 0);

function median(list) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The share of the notes that start in each twelfth of the beat. */
function places(notes, beats) {
  const out = Array(SLOTS).fill(0);
  let i = 0;
  for (const x of notes) {
    while (i + 2 < beats.length && beats[i + 1] <= x.start + EARLY) i++;
    const at = Math.round(((x.start - beats[i]) / (beats[i + 1] - beats[i])) * SLOTS) % SLOTS;
    out[(at + SLOTS) % SLOTS] += 1 / notes.length;
  }
  return out;
}

/**
 * How many different notes are struck where a chord starts. Two full chords a bar
 * in a ballad and one plain chord a bar at twice the tempo have the same rhythm.
 */
function fullness(notes, chordStarts) {
  const struck = chordStarts.map((t) => new Set(notes.filter((x) => Math.abs(x.start - t) < STRUCK).map((x) => x.midi % 12)).size);
  return struck.reduce((a, b) => a + b, 0) / Math.max(1, struck.length);
}

/** What speaks for or against one tempo. The order is that of the weights. */
function clues(notes, all, seconds, bpm) {
  const inBeats = (list) => list.map((s) => (s * bpm) / 60);
  const chords = inBeats(all.chords);
  const between = inBeats(all.notes);
  const bass = inBeats(all.bass);
  const { cost, empty, beats } = reading(notes, bpm);
  const at = places(notes, beats);
  const far = Math.log2(bpm / CENTER);
  const usual = median(chords);
  const usually = (n) => is(Math.abs(usual / n - 1) < 0.12);
  const dense = Math.log2(Math.max(0.1, all.notes.length / ((seconds * bpm) / 60)));
  const sixteenths = at[3] + at[9];
  return [
    cost / seconds, empty / seconds, far, far * far,
    ...[[1, 0.3], [2, 0.3], [3, 0.3], [4, 0.4], [6, 0.4], [8, 0.6]].map(([n, off]) => around(chords, n, off)),
    share(chords, (x) => x > 8.6), share(chords, (x) => Math.abs(x - Math.round(x)) > 0.3),
    ...[1, 2, 3, 4, 6, 8].map(usually),
    ...[1 / 4, 1 / 3, 1 / 2, 1, 2].map((n) => around(between, n, 0.2 * n)),
    ...[1 / 2, 1, 2, 4].map((n) => around(bass, n, 0.2 * n)),
    dense, dense * dense,
    at[8] + at[7] / 2, at[4], at[6], sixteenths, at[0], at[8] * far, sixteenths * far,
    around(between, 2 / 3, 0.08), around(between, 0.75, 0.05), around(between, 1.5, 0.1),
    around(bass, 1.5, 0.15), around(bass, 0.75, 0.06), around(bass, 0.25, 0.05), around(bass, 1 / 3, 0.05),
    usually(16), Math.max(0, far - 0.6), Math.max(0, -far - 0.6),
    all.full, all.full * far,
  ];
}

/** How well a tempo reads; only differences between tempos of one song mean something. */
function weigh(list) {
  return WEIGHTS.reduce((sum, row, k) => sum + OUT[k] * Math.tanh(row.reduce((s, w, i) => s + w * list[i], BIAS[k])), 0);
}

/**
 * The tempos it could be, `bpm` first, each with how well it reads.
 * @returns {{bpm:number, score:number}[]}
 */
export function weighTempos(notes, bpm, chordStarts) {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const seconds = Math.max(...notes.map((x) => x.end)) - chordStarts[0];
  const all = { chords: gaps(chordStarts), notes: gaps(onsets(notes)), bass: gaps(onsets(notes.filter((x) => x.midi < BASS_TOP))), full: fullness(notes, chordStarts) };
  const options = RATIOS.map((r) => bpm * r).filter((v) => v === bpm || (v >= MIN_BPM && v <= MAX_BPM));
  return options.map((v) => ({ bpm: v, score: weigh(clues(sorted, all, seconds, v)) }));
}

/**
 * The tempo that reads best among `bpm`, its half, its double and the three-against-two ones.
 * @param {Note[]} notes
 * @param {number} bpm
 * @param {number[]} chordStarts when each chord starts, in seconds
 */
export function chooseTempo(notes, bpm, chordStarts) {
  if (chordStarts.length < 3) return bpm;
  return weighTempos(notes, bpm, chordStarts).reduce((a, b) => (b.score > a.score ? b : a)).bpm;
}
