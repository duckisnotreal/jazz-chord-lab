// Jazz pianists often play the tune a little behind the beat: every note comes
// the same moment after the left hand. For the search of the tempo and the beats
// that moment is taken out; the notes themselves stay as they were played.

/** @typedef {import('../music/theory.js').Note} Note */

const TUNE = 60; // midi
const TOP = 0.06; // s: the highest of what is struck together
export const FAR = 0.15; // s after the other hand: this is no longer the same beat
const NEAR = 0.02; // s around the usual delay
const LEAST = 0.025; // s: less is only a loose touch or a rolled chord
const FEW = 8; // notes that show it
const SHARE = 0.6; // of the tune notes that go with a note of the other hand
const PART = 0.4; // of the time between two strikes of the other hand: more is an arpeggio, a tremolo or a rolled chord
const RUN = 0.3; // of the delay: a note this near to as long before the one the tune follows makes them steps of one run
const SAME = 0.12; // the same for a note of the tune over the left hand: a swung one can come just before the beat

/**
 * How far the tune is behind the other hand, in seconds; 0 when it is not, or not steadily.
 * @param {Note[]} tune
 * @param {Note[]} rest the other notes, by start
 */
function delayOf(tune, rest) {
  const others = rest.map((x) => x.start);
  const delays = []; // {delay, gap}: gap = to the strike before or after the one it follows
  let i = 0;
  for (const { start } of tune) {
    while (i < others.length && others[i] < start - FAR) i++;
    let near = -1;
    for (let k = i; k < others.length && others[k] < start + TOP; k++) if (near < 0 || Math.abs(start - others[k]) < Math.abs(start - others[near])) near = k;
    if (near < 0) continue;
    // Notes of one chord are never struck at exactly the same moment.
    let first = near;
    while (first > 0 && others[near] - others[first - 1] < NEAR) first--;
    let next = near + 1;
    while (next < others.length && others[next] - others[near] < NEAR) next++;
    delays.push({ delay: start - others[near], after: rest[near], gap: Math.min(others[near] - (others[first - 1] ?? -Infinity), (others[next] ?? Infinity) - others[near]) });
  }
  delays.sort((a, b) => a.delay - b.delay);
  let best = [];
  for (let from = 0, to = 0; from < delays.length; from++) {
    while (to < delays.length && delays[to].delay <= delays[from].delay + 2 * NEAR) to++;
    if (to - from > best.length) best = delays.slice(from, to);
  }
  const usual = best[best.length >> 1]?.delay ?? 0;
  if (best.length < FEW || best.length < SHARE * delays.length || usual < LEAST) return 0;
  if (best.filter((x) => usual < PART * x.gap).length <= best.length / 2) return 0;
  const before = (list, t, near) => list.some((x) => Math.abs(t - x.start - usual) < near * usual);
  const inRun = best.filter(({ after }) => before(rest, after.start, RUN) || before(tune, after.start, after.midi < TUNE ? SAME : RUN));
  return inRun.length < best.length / 2 ? usual : 0;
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
  const delay = delayOf(notes.filter((_, i) => isTune[i]), notes.filter((_, i) => !isTune[i]));
  if (!delay) return notes;
  return notes.map((x, i) => (isTune[i] ? { ...x, start: x.start - delay, end: x.end - delay } : x)).sort((a, b) => a.start - b.start || a.midi - b.midi);
}
