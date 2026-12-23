// Typed chords with bars between them.
import { readChords } from '../music/jazzier.js';

const SLASH = /(?:^|\s)\/(?=\s|$)/; // a slash on its own: the chord goes on for a beat

/**
 * Typed chords by bar. '%' or an empty bar repeats the bar before; a bar without
 * a chord I know keeps its place. '/' = the chord goes on. Without '|' there is one long row.
 * @param {string} text
 * @returns {{bars:string[][], unknown:string[], chords:any[], barred:boolean, slashed:boolean}}
 */
export function readBars(text) {
  const bars = [];
  const unknown = [];
  const all = [];
  const inner = text.trim().replace(/^\|+:?|:?\|+$/g, '').replace(/:?\|\|+:?/g, '|'); // the lines around it, double lines, repeat signs
  for (const line of inner.split('\n')) {
    line.trim().replace(/^\||\|$/g, '').split('|').forEach((part, i, row) => {
      if (/^\s*%?\s*$/.test(part)) {
        if (bars.length && (part.includes('%') || row.length > 1)) bars.push(bars.at(-1));
        return;
      }
      const bar = [];
      part.split(SLASH).forEach((piece, k) => {
        if (k) bar.push('/');
        const read = readChords(piece);
        unknown.push(...read.unknown);
        all.push(...read.chords);
        bar.push(...read.chords.map((c) => c.symbol));
      });
      if (bar.length || bars.length) bars.push(bar.length ? bar : ['/']);
    });
  }
  return { bars, unknown, chords: all, barred: /[|\n]/.test(text.trim()), slashed: SLASH.test(text) };
}
