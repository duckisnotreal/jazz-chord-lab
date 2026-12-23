// A transcribed song for the band: its chords in bars, its melody and its key.
import { DIVISIONS, engrave } from '../export/engrave.js';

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
