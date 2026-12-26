// Do two ears hear the same music? A piano model that listens to something that
// is no piano does not agree with the ear that knows any instrument.

/** @typedef {import('../music/theory.js').Note} Note */

const SURE = 0.4; // loudness of the quick ear's notes that count for that
const SAME = 0.08; // s
const FEW = 8; // notes that say nothing yet
const AGREE = 0.6; // share the close ear must have too; on piano alone it has 0.87 or more
const SUNG = 0.75; // below this somebody sings, when what is lost is one line
const ONE_LINE = 1.35; // lost notes at once: a singer 1.0 to 1.2, other instruments 1.4 (sax) to 4 (organ), a band 1.6
const AS_MANY = 0.7; // notes that the close ear hears for each one of the quick ear, at least
const TICK = 0.05; // s

/** Share of the quick ear's surest notes that the close ear has as well; with too few to tell 1, or 0 when the close ear hears nothing at all.
 * @param {Note[]} quick
 * @param {{midi:number, start:number}[]} close
 */
export function agreement(quick, close) {
  const sure = quick.filter((x) => x.amp >= SURE);
  if (sure.length < FEW) return close.length || !sure.length ? 1 : 0;
  return (sure.length - lostNotes(sure, close).length) / sure.length;
}

/** The notes that the close ear does not have. */
function lostNotes(quick, close) {
  const byKey = new Map();
  for (const y of close) (byKey.get(y.midi) ?? byKey.set(y.midi, []).get(y.midi)).push(y.start);
  return quick.filter((x) => !byKey.get(x.midi)?.some((t) => Math.abs(t - x.start) < SAME));
}

/** How many of these notes sound at once, on average over the time in which any does. @param {Note[]} notes */
function atOnce(notes) {
  const ticks = new Map();
  for (const x of notes) for (let k = Math.ceil(x.start / TICK); k * TICK < x.end; k++) ticks.set(k, (ticks.get(k) ?? 0) + 1);
  return ticks.size ? [...ticks.values()].reduce((s, n) => s + n, 0) / ticks.size : 0;
}

/**
 * Is it a piano that the close ear hears, so that its notes are the better ones? Either it has what the quick ear is
 * sure of, or somebody sings to the piano: the quick ear writes the singing down, the close one does not, so all that is
 * lost is one line.
 * @param {Note[]} quick
 * @param {{midi:number, start:number}[]} close of the same seconds
 * @returns {{piano:boolean, sung:boolean}}
 */
export function hearsPiano(quick, close) {
  const agrees = agreement(quick, close);
  if (agrees >= SUNG) return { piano: true, sung: false };
  const sung = close.length >= AS_MANY * quick.length && atOnce(lostNotes(quick.filter((x) => x.amp >= SURE), close)) < ONE_LINE;
  return { piano: sung || agrees >= AGREE, sung };
}
