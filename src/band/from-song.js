// A transcribed song for the band: its chords in bars, its melody and its key.
import { DIVISIONS, engrave } from '../export/engrave.js';
import { timesOf } from '../music/with-tune.js';

/**
 * A row of chords on its way to the Band tab: a bar for each, shared with those that were put in after it. A row of a song
 * takes the tune and the bars of the song along.
 * @param {{symbol:string, added?:boolean, start?:number, end?:number}[]} row
 * @param {{arr:import('../music/theory.js').Arrangement, title?:string}|null} [song] where the row comes from
 */
export function rowForBand(row, song) {
  const spans = song?.arr.melody?.length && song.arr.beats?.length ? timesOf(row, song.arr.beats) : null;
  const whole = spans && songForBand(withChords(song.arr, row.map((x, i) => ({ ...x, ...spans[i] }))), song.title);
  return whole || { text: row.reduce((all, { symbol, added }, i) => all + (i ? (added ? ' ' : ' | ') : '') + symbol, '') };
}

/**
 * The same song with another row of chords: its tune and its bars stay.
 * @param {import('../music/theory.js').Arrangement} arr
 * @param {{symbol:string, start:number, end:number, added?:boolean}[]} row added: was put in. Without a beat of its own it is left out.
 */
export function withChords(arr, row) {
  const { measure, shift } = engrave(arr);
  const perBar = measure / DIVISIONS;
  const first = (((-shift / DIVISIONS) % perBar) + perBar) % perBar;
  const beat = (t) => arr.beats.reduce((best, b, i) => (Math.abs(b - t) < Math.abs(arr.beats[best] - t) ? i : best), 0);
  const on = row.map((c) => beat(c.start));
  const chords = row.filter((c, i) => !c.added || (on[i] !== on[i - 1] && on[i] !== on[i + 1])).map(({ symbol, start, end }) => ({ start, end, chord: { symbol } }));
  return /** @type {import('../music/theory.js').Arrangement} */ (/** @type {any} */ ({ ...arr, bar: arr.bar ?? { perBar, first }, chords }));
}

/**
 * @param {import('../music/theory.js').Arrangement} arr
 * @param {string} [title]
 * @returns {{text:string, song:import('./parts.js').Song & {title?:string}}|null} text = the chords as typed, by bar
 */
export function songForBand(arr, title) {
  const { tune, chords, measures, measure, keys } = engrave(arr);
  if (!chords.length) return null;
  const total = measures * measure;
  const list = chords
    .map((c) => ({ symbol: c.span.chord.symbol, start: Math.min(c.div, total - DIVISIONS) }))
    .filter((c, i, all) => i === all.length - 1 || all[i + 1].start > c.start)
    .map((c, i, all) => ({ ...c, len: (all[i + 1]?.start ?? total) - c.start }));
  const bars = Array.from({ length: measures }, (_, n) => {
    const here = list.filter((c) => c.start >= n * measure && c.start < (n + 1) * measure).map((c) => c.symbol);
    return here.length ? here.join(' ') : '%';
  });
  while (bars[0] === '%') bars.shift(); // a pickup has no chord
  return {
    text: bars.join(' | '),
    song: { chords: list, total, per: measure / DIVISIONS, bpm: Math.round(arr.bpm || 120), key: arr.key, keys, melody: tune, title },
  };
}
