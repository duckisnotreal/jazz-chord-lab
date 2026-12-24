// Jazz pianists often play the tune a little behind the beat: every note comes
// the same moment after the left hand. For the search of the tempo and the beats
// that moment is taken out; the notes themselves stay as they were played.

/** @typedef {import('../music/theory.js').Note} Note */

const TUNE = 60; // midi
const TOP = 0.06; // s: the highest of what is struck together
const FAR = 0.15; // s after the other hand: this is no longer the same beat
const NEAR = 0.02; // s around the usual delay
const LEAST = 0.025; // s: less is only a loose touch or a rolled chord
const FEW = 8; // notes that show it
const SHARE = 0.6; // of the tune notes that go with a note of the other hand

/**
 * How far the tune is behind the other hand, in seconds; 0 when it is not, or not steadily.
 * @param {Note[]} tune
 * @param {number[]} others when the rest is struck, in order
 */
function delayOf(tune, others) {
  const delays = [];
  let i = 0;
  for (const { start } of tune) {
    while (i < others.length && others[i] < start - FAR) i++;
    let nearest = Infinity;
    for (let k = i; k < others.length && others[k] < start + TOP; k++) if (Math.abs(start - others[k]) < Math.abs(nearest)) nearest = start - others[k];
    if (nearest < Infinity) delays.push(nearest);
  }
  delays.sort((a, b) => a - b);
  let best = [];
  for (let from = 0, to = 0; from < delays.length; from++) {
    while (to < delays.length && delays[to] <= delays[from] + 2 * NEAR) to++;
    if (to - from > best.length) best = delays.slice(from, to);
  }
  const usual = best[best.length >> 1] ?? 0;
  return best.length >= FEW && best.length >= SHARE * delays.length && usual >= LEAST ? usual : 0;
}

/**
 * The notes with the tune on the beat.
 * @param {Note[]} notes by start
 * @returns {Note[]} the same list when the tune is not behind
 */
export function onTime(notes) {
  const isTune = notes.map((x, i) => {
    if (x.midi < TUNE) return false;
    for (let k = i - 1; k >= 0 && x.start - notes[k].start < TOP; k--) if (notes[k].midi > x.midi) return false;
    // The top of a chord whose tune note follows is not the tune.
    for (let k = i + 1; k < notes.length && notes[k].start - x.start < FAR; k++) if (notes[k].midi > x.midi) return false;
    return true;
  });
  const delay = delayOf(notes.filter((_, i) => isTune[i]), notes.filter((_, i) => !isTune[i]).map((x) => x.start));
  if (!delay) return notes;
  return notes.map((x, i) => (isTune[i] ? { ...x, start: x.start - delay, end: x.end - delay } : x)).sort((a, b) => a.start - b.start || a.midi - b.midi);
}
