// Rolled chords: the notes of one chord, struck one after the other from the bottom up and held. They belong together
// in the hands, in the tune (only the top note can be part of it) and on paper.

/** @typedef {import('../music/theory.js').Note} Note */
/** @typedef {{from:number, to:number, notes:Note[]}} Roll from, to = when its first and its last note are struck */

const TOGETHER = 0.035; // s, notes this close are struck at once
const NEXT = 0.07; // s from one finger to the next
const NEXT_OF_MANY = 0.095; // s, when there are three or more
const STEP = 3; // semitones between them on average; a run goes in smaller steps
const HELD = 0.12; // s after the last note is struck all are still down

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
    if (list.length && x.start - list.at(-1).t < TOGETHER) list.at(-1).notes.push(x);
    else list.push({ t: x.start, notes: [x] });
  }
  const out = new Map();
  const isChord = (strikes) => {
    const all = strikes.flatMap((s) => s.notes);
    const quick = strikes.length > 2 || strikes[1].t - strikes[0].t < NEXT;
    return quick && highest(all) - lowest(all) >= STEP * (all.length - 1) && all.every((x) => x.end > strikes.at(-1).t + HELD);
  };
  for (let i = 0; i < list.length; ) {
    let j = i + 1;
    while (j < list.length && list[j].t - list[j - 1].t < NEXT_OF_MANY && lowest(list[j].notes) > highest(list[j - 1].notes)) j++;
    // The last notes may go on with something else: the longest beginning that is a chord.
    while (j - i > 1 && !isChord(list.slice(i, j))) j--;
    if (j - i > 1) {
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
