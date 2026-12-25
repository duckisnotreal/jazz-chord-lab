// An easy version of a sheet: the tune alone in the right hand, and under it each chord as one hand can hold it.
import { DIVISIONS } from '../analysis/rhythm.js';
import { engrave } from '../export/engrave.js';
import { chordTones, parseSymbol } from '../music/chords.js';
import { pc } from '../music/theory.js';

/** @typedef {import('../music/theory.js').Arrangement} Arrangement */

const QUICK = 0.2; // s: of notes that follow each other faster, only the stronger one stays
const LOWEST = 45; // where the bass of a chord begins: close chords further down sound muddy
const LOWER = 33; // but so far down it may go under a low tune
const BELOW = 1; // semitones, at least, between a chord and the tune
const SOFT = 0.75; // the chords, of the loudness of the tune
const HALF = 2 * DIVISIONS;

const inBeat = (div) => div % DIVISIONS;
/** How strong a place in the beat is: the beat, the middle, thirds, quarters, the rest. */
const strength = (div) => [0, 6, 4, 8, 3, 9].indexOf(inBeat(div)) < 0 ? 0 : 6 - [0, 6, 4, 8, 3, 9].indexOf(inBeat(div));

/** The tune without what is too quick, on eighths, triplets and sixteenths. @returns {{from:number, to:number, midi:number, amp:number}[]} */
function plainTune({ tune, seconds, compound }) {
  const out = [];
  for (const { startDiv, durDiv, notes } of tune) {
    const x = { from: startDiv, to: startDiv + durDiv, ...notes.at(-1) };
    let stays = true;
    while (out.length && seconds(x.from) - seconds(out.at(-1).from) < QUICK) {
      if (strength(x.from) <= strength(out.at(-1).from)) {
        out.at(-1).to = Math.max(out.at(-1).to, x.to);
        stays = false;
        break;
      }
      out.pop();
    }
    if (stays) out.push(x);
  }
  const beatOf = (div) => Math.floor(div / DIVISIONS);
  const thirds = new Set(out.filter((x) => inBeat(x.from) === 4 || inBeat(x.from) === 8).map((x) => beatOf(x.from)));
  for (const x of out) {
    const step = compound || thirds.has(beatOf(x.from)) ? 4 : 3;
    if (inBeat(x.from) !== DIVISIONS / 2) x.from = Math.round(x.from / step) * step;
  }
  return out.filter((x, i) => !i || x.from > out[i - 1].from).map((x, i, all) => ({ ...x, to: Math.max(x.from + 1, Math.min(x.to, all[i + 1]?.from ?? Infinity)) }));
}

/**
 * A chord for one hand, its bass at the bottom and the rest close above it: a triad, or the third and the seventh.
 * @param {string} symbol
 * @param {number} ceiling the lowest note of the tune over it
 * @returns {number[]} midi, from low to high
 */
export function handful(symbol, ceiling = Infinity) {
  const chord = parseSymbol(symbol);
  if (!chord) return [];
  const steps = chordTones(symbol).map((p) => pc(p - chord.root));
  const first = (...list) => list.find((s) => steps.includes(s));
  const third = first(4, 3, 5, 2);
  const seventh = first(11, 10) ?? (steps.includes(6) || !steps.includes(7) ? first(9) : undefined);
  const fifth = first(7, 6, 8);
  const bass = chord.bass ?? chord.root;
  const upper = [third, ...(seventh === undefined ? [fifth] : [fifth === 7 ? undefined : fifth, seventh]), ...(pc(bass) === pc(chord.root) ? [] : [0])]
    .filter((s) => s !== undefined)
    .map((s) => pc(chord.root + s))
    .filter((p) => p !== pc(bass));
  const from = (low) => {
    const root = low + pc(bass - low);
    return [root, ...upper.map((p) => root + 1 + pc(p - root - 1)).filter((m) => m > root + 1 || upper.length < 3)].sort((a, b) => a - b);
  };
  const all = [LOWEST, LOWER].map(from).find((notes) => notes.at(-1) + BELOW < ceiling) ?? from(LOWER);
  return all.filter((m, i) => !i || m + BELOW < ceiling).slice(0, 4);
}

/**
 * @param {Arrangement} arr
 * @returns {Arrangement} the same song, easier: written where its notes stand in the full sheet
 */
export function easyVersion(arr) {
  const full = engrave(arr);
  const { chords, measures, measure, seconds, off, compound } = full;
  const tune = plainTune(full);
  const note = (from, to, midi, amp) => ({ start: seconds(from), end: seconds(to), midi, amp });
  const melody = tune.map((x) => note(x.from, x.to, x.midi, x.amp));
  const same = { ...arr, easy: true, grid: { off, compound }, pedal: undefined };
  if (!chords.length) return { ...same, melody, voicing: [] };
  const amp = SOFT * (tune.reduce((s, x) => s + x.amp, 0) / Math.max(1, tune.length) || 1);
  const every = measure === 2 * HALF ? HALF : measure; // twice a bar, or once in three beats
  const bass = [];
  const voicing = [];
  chords.forEach(({ div, span }, i) => {
    const end = chords[i + 1]?.div ?? measures * measure;
    for (let from = div; from < end; ) {
      let to = Math.min(end, (Math.floor(from / every) + 1) * every);
      if (!tune.some((x) => x.from >= to && x.from < end)) to = end; // nothing new is played over it: it is held
      const over = tune.filter((x) => x.from < to && x.to > from).map((x) => x.midi);
      const [low, ...rest] = handful(span.chord.symbol, Math.min(...over));
      if (low !== undefined) bass.push(note(from, to, low, amp));
      for (const m of rest) voicing.push({ ...note(from, to, m, amp), hand: 'L' });
      from = to;
    }
  });
  return { ...same, melody, voicing, bass };
}
