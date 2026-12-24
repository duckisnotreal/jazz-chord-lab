// Where the player clearly slows down, and where the tempo comes back: "rit." and "a tempo".
// Every performance breathes a little; a sheet full of these words helps nobody. So only
// what a listener notices is written, and not more than once in a few bars.

const AROUND = 12; // beats on both sides that tell what is usual here
const SLOWER = 1.1; // this much longer than usual: the slowing has begun
const CLEARLY = 1.15; // at least one beat gets this long ...
const TOGETHER = 0.8; // ... and all of them together cost this many beats
const FEWEST = 2; // beats
const BACK = 1.08; // close enough to usual again
const APART = 24; // beats between two of them
const LAST = 6; // beats: this near the end nothing comes back

/**
 * @param {number[]} lengths how long each beat of the piece is, in seconds
 * @returns {{beat:number, mark:'rit.'|'a tempo'}[]}
 */
export function tempoMarks(lengths) {
  const usual = lengths.map((_, i) => {
    const near = lengths.slice(Math.max(0, i - AROUND), i + AROUND + 1).sort((a, b) => a - b);
    return near[near.length >> 1];
  });
  const slow = lengths.map((x, i) => x / usual[i]);
  const found = [];
  for (let i = 0; i < slow.length; i++) {
    if (slow[i] < SLOWER) continue;
    let end = i;
    while (end + 1 < slow.length && slow[end + 1] >= SLOWER) end++;
    const run = slow.slice(i, end + 1);
    if (run.length >= FEWEST && Math.max(...run) >= CLEARLY && run.reduce((s, x) => s + x - 1, 0) >= TOGETHER) {
      found.push({ from: i, to: end + 1, lost: run.reduce((s, x) => s + x - 1, 0) });
    }
    i = end;
  }
  // The clearest ones first, each with room around it.
  const kept = [];
  for (const x of found.sort((a, b) => b.lost - a.lost)) if (kept.every((y) => Math.abs(x.from - y.from) >= APART)) kept.push(x);
  return kept.sort((a, b) => a.from - b.from).flatMap(({ from, to }) => {
    const back = slow.findIndex((x, i) => i >= to && x <= BACK);
    const goesOn = back >= 0 && slow.length - back >= LAST;
    return [{ beat: from, mark: /** @type {const} */ ('rit.') }, ...(goesOn ? [{ beat: back, mark: /** @type {const} */ ('a tempo') }] : [])];
  });
}
