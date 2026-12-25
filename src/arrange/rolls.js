// Rolled chords: the notes of one chord, struck one after the other from the bottom up and held. They belong together
// in the hands, in the tune (only the top note can be part of it) and on paper. And crushed notes: struck with their
// neighbour and let go at once.

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {{from:number, to:number, notes:Note[]}} Roll from, to = when its first and its last note are struck */

const TOGETHER = 0.035; // s, notes this close are struck at once
const NEXT = 0.07; // s from one finger to the next
const NEXT_OF_MANY = 0.095; // s, when there are three or more
const NEXT_OF_LAST = 0.13; // s, in the last chord of a piece, which may also be rolled from the top down
const STEP = 3; // semitones between them on average; a run goes in smaller steps
const HELD = 0.12; // s after the last note is struck all are still down
const HELD_OF_MANY = 0.06; // s, when more than three were struck one after the other: the lowest are let go first
const PACE = 1.4; // times the time between its notes: what is nearer before and after a chord belongs to the same run
const FINGERS = 10;
const BRUSHED = 0.1; // s, a crushed note is shorter
const STAYS = 0.2; // s, and its neighbour at least this long; when both are short, both belong to a short chord

const lowest = (notes) => Math.min(...notes.map((x) => x.midi));
const highest = (notes) => Math.max(...notes.map((x) => x.midi));

/**
 * The rolled chords among some notes, by their notes.
 * @param {Note[]} notes
 * @returns {Map<Note, Roll>}
 */
export function rollsIn(notes) {
  const list = [];
  for (const x of [...notes].sort((a, b) => a.start - b.start)) {
    if (list.length && x.start - list.at(-1).t < TOGETHER) {
      list.at(-1).notes.push(x);
      list.at(-1).to = x.start;
    } else list.push({ t: x.start, to: x.start, notes: [x] });
  }
  const out = new Map();
  const isChord = (strikes) => {
    const all = strikes.flatMap((s) => s.notes);
    const last = strikes.at(-1);
    const quick = strikes.length > 2 || strikes[1].t - strikes[0].to < NEXT;
    return quick && highest(all) - lowest(all) >= STEP * (all.length - 1) && all.every((x) => x.end > last.t + (strikes.length > 3 && !last.notes.includes(x) ? HELD_OF_MANY : HELD));
  };
  /** Broken chords in the pedal: the notes go on at the same pace before and after. */
  const inRun = (i, j) => {
    const near = (PACE * (list[j - 1].t - list[i].t)) / (j - 1 - i);
    return i > 0 && j < list.length && list[i].t - list[i - 1].t < near && list[j].t - list[j - 1].t < near;
  };
  /** Whether all that is left is one chord from the top down. */
  const isLastDown = (i) => {
    const rest = list.slice(i);
    return rest.length > 2 && rest.length <= FINGERS && rest.every((s, k) => !k || (s.t - rest[k - 1].to < NEXT_OF_LAST && highest(s.notes) < lowest(rest[k - 1].notes)));
  };
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    while (j < list.length && list[j].t - list[j - 1].to < NEXT_OF_MANY && lowest(list[j].notes) > highest(list[j - 1].notes)) j++;
    if (list.slice(i, j).flatMap((s) => s.notes).length > FINGERS) {
      i = j; // a run
      continue;
    }
    if (isLastDown(i)) j = list.length;
    // The last notes may go on with something else: the longest beginning that is a chord.
    while (j - i > 1 && !isChord(list.slice(i, j))) j--;
    if (j - i > 1 && !inRun(i, j)) {
      const all = list.slice(i, j).flatMap((s) => s.notes);
      const roll = { from: list[i].t, to: Math.max(...all.map((x) => x.start)), notes: all };
      for (const x of all) out.set(x, roll);
    }
    i = j;
  }
  return out;
}

/**
 * The rolled chords of each hand, and those that go on from the left hand to the right.
 * @param {Note[]} left
 * @param {Note[]} right
 * @returns {Map<Note, Roll>}
 */
export function rolledChords(left, right) {
  const out = new Map([...rollsIn(left), ...rollsIn(right)]);
  const lefts = new Set(left);
  for (const roll of new Set(rollsIn([...left, ...right]).values())) {
    const mine = roll.notes.filter((x) => lefts.has(x)).length;
    if (!mine || mine === roll.notes.length) continue;
    if (roll.notes.every((x) => (out.get(x)?.notes ?? []).every((y) => roll.notes.includes(y)))) for (const x of roll.notes) out.set(x, roll);
  }
  return out;
}

/** The crushed notes among some that are struck together: a semitone from one that stays. @param {Note[]} notes */
export function crushedIn(notes) {
  const long = (x) => x.end - x.start;
  return notes.filter((x) => long(x) < BRUSHED && notes.some((y) => Math.abs(y.midi - x.midi) === 1 && long(y) >= STAYS && Math.abs(y.start - x.start) <= TOGETHER));
}
