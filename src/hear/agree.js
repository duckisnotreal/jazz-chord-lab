// Do two ears hear the same music? A piano model that listens to something that
// is no piano does not agree with the ear that knows any instrument.

/** @typedef {import('../music/theory.js').Note} Note */

const SURE = 0.4; // loudness of the quick ear's notes that count for that
const SAME = 0.08; // s
const FEW = 8; // notes that say nothing yet

/** Share of the quick ear's surest notes that the close ear has as well; with too few to tell 1, or 0 when the close ear hears nothing at all.
 * @param {Note[]} quick
 * @param {{midi:number, start:number}[]} close
 */
export function agreement(quick, close) {
  const sure = quick.filter((x) => x.amp >= SURE);
  if (sure.length < FEW) return close.length || !sure.length ? 1 : 0;
  const byKey = new Map();
  for (const y of close) (byKey.get(y.midi) ?? byKey.set(y.midi, []).get(y.midi)).push(y.start);
  return sure.filter((x) => byKey.get(x.midi)?.some((t) => Math.abs(t - x.start) < SAME)).length / sure.length;
}
