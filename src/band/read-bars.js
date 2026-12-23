// Typed chords with bars between them.
import { readChords } from '../music/jazzier.js';

/**
 * Typed chords by bar. '%' repeats the bar before. Without '|' there is one long row.
 * @param {string} text
 */
export function readBars(text) {
  const bars = [];
  const unknown = [];
  const all = [];
  for (const part of text.split(/[|\n]/)) {
    if (/^\s*%\s*$/.test(part) && bars.length) {
      bars.push(bars.at(-1));
      continue;
    }
    const read = readChords(part);
    unknown.push(...read.unknown);
    all.push(...read.chords);
    if (read.chords.length) bars.push(read.chords.map((c) => c.symbol));
  }
  return { bars, unknown, chords: all, barred: /[|\n]/.test(text.trim()) };
}
