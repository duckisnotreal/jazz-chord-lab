// Learning a piece: it is cut into short parts, and a part is played round after round, slower, with one hand or both. Times
// "in the song" are those of the sheet; times "in the round" begin with 0 where the part begins, and are longer when it is slow.

/** @typedef {import('../audio/sheet-player.js').Played} Played */
/** @typedef {{notes:(Played & {cls?:string})[], bars:number[], length:number, feet:{start:number, end:number}[], perBar:number}} Sheet from sheetNotes() */
/** @typedef {{from:number, to:number, start:number, end:number}} Part bars from (0 is the first) up to `to`, and when they are, in the song */
/** @typedef {'both'|'left'|'right'} Hands */
/** @typedef {'mine'|'other'|'both'|'beat'} Hear what the piano of the page plays: what is learned, the other hand, both hands, or nothing */

const EARLY = 0.06; // s: a grace note, or a hand that is a little early, belongs to the bar that begins now
const RINGS = 0.4; // s that the last notes of a round may ring on
const TOGETHER = 0.045; // s from one note to the next: struck as one chord, rolled ones too
const LEAST = 0.05; // s of a note

const isLeft = (x) => x.cls === 'lh';
const ofHands = (hands) => (x) => hands === 'both' || isLeft(x) === (hands === 'left');

/** The parts of a piece. No bar is left alone at the end. @param {Sheet} sheet @param {number} size bars; Infinity: all @returns {Part[]} */
export function partsOf({ bars, length }, size) {
  if (!bars.length) return [];
  const all = Math.min(size, bars.length);
  const count = Math.floor(bars.length / all) + (bars.length % all > all / 2 ? 1 : 0); // a short rest belongs to the last part
  return Array.from({ length: count }, (_, i) => {
    const [from, to] = [i * all, i === count - 1 ? bars.length : (i + 1) * all];
    return { from, to, start: bars[from], end: to < bars.length ? bars[to] : Math.max(length, bars[from] + LEAST) };
  });
}

/** Which hands have something to play. @param {Sheet} sheet @returns {{left:boolean, right:boolean}} */
export const handsOf = ({ notes }) => ({ left: notes.some(isLeft), right: notes.some((x) => !isLeft(x)) });

const inPart = ({ start, end }) => (x) => x.start >= start - EARLY && x.start < end - EARLY;

/**
 * One round of a part.
 * @param {Sheet} sheet
 * @param {Part} part
 * @param {{hands:Hands, speed:number, hear?:Hear}} how speed: 1 = as in the song
 * @returns {{notes:Played[], show:Played[], perBar:number, feet:{start:number, end:number}[], beats:number[], seconds:number}} times in the round; notes: to
 *   hear; show: to play; beats: the first of each bar is a whole number of perBar
 */
export function roundOf({ notes, feet, bars, perBar }, part, { hands, speed, hear = 'mine' }) {
  const at = (t) => Math.max(0, (t - part.start) / speed);
  const seconds = (part.end - part.start) / speed;
  const all = notes.filter(inPart(part)).map((x) => {
    const start = at(x.start);
    const end = Math.min(seconds, Math.max(start + LEAST, at(x.end)));
    return { ...x, start, end, until: Math.min(seconds + RINGS, Math.max(end, at(x.until ?? x.end))) };
  });
  const beats = [];
  for (let b = part.from; b < part.to; b++) {
    const [from, to] = [bars[b], b + 1 < part.to ? bars[b + 1] : part.end];
    for (let k = 0; k < perBar; k++) beats.push(at(from + ((to - from) * k) / perBar));
  }
  const show = all.filter(ofHands(hands));
  const other = hands === 'both' ? show : all.filter((x) => !show.includes(x));
  const heard = { mine: show, other, both: all, beat: [] }[hear];
  return {
    notes: heard,
    show,
    perBar,
    feet: !heard.length ? [] : feet.filter((f) => f.end > part.start && f.start < part.end).map((f) => ({ start: at(f.start), end: Math.min(seconds, at(f.end)) })),
    beats,
    seconds,
  };
}

/** Which hands have something to play in this part. @param {Sheet} sheet @param {Part} part @returns {{left:boolean, right:boolean}} */
export const handsIn = ({ notes }, part) => handsOf({ notes: notes.filter(inPart(part)) });

/** What is struck together, one after the other. @param {Sheet} sheet @param {Part} part @param {Hands} hands @returns {{at:number, keys:{midi:number, cls?:string}[]}[]} at: s in the song */
export function stepsOf({ notes }, part, hands) {
  const steps = [];
  let last = -Infinity;
  for (const x of notes.filter((y) => inPart(part)(y) && ofHands(hands)(y)).sort((a, b) => a.start - b.start)) {
    if (x.start - last > TOGETHER) steps.push({ at: x.start, keys: [] });
    last = x.start;
    const { keys } = steps.at(-1);
    if (!keys.some((k) => k.midi === x.midi)) keys.push({ midi: x.midi, cls: x.cls });
  }
  return steps;
}

/** Waits for the right keys, step by step. @param {ReturnType<typeof stepsOf>} steps */
export function createWaiter(steps) {
  let k = 0;
  let missing = new Set(steps[0]?.keys.map((x) => x.midi));
  let wrong = 0;
  const next = () => {
    k++;
    missing = new Set(steps[k]?.keys.map((x) => x.midi));
  };
  return {
    /** The step that is waited for; null at the end. */
    get step() {
      return steps[k] ?? null;
    },
    /** The keys of the step after it. */
    get soon() {
      return (steps[k + 1]?.keys ?? []).map((x) => x.midi);
    },
    /** How many of how many are done. */
    get done() {
      return k;
    },
    /** Which of its keys are not pressed yet. */
    get missing() {
      return [...missing];
    },
    /** Keys that were pressed by mistake. */
    get wrong() {
      return wrong;
    },
    /** A key goes down. @param {number} midi @returns {'next'|'more'|'wrong'} */
    press(midi) {
      if (!steps[k]) return 'wrong';
      if (!missing.delete(midi)) {
        if (steps[k].keys.some((x) => x.midi === midi)) return 'more'; // once more: no harm
        wrong++;
        return 'wrong';
      }
      if (missing.size) return 'more';
      next();
      return 'next';
    },
    /** Without a keyboard that tells: on to the next. */
    skip: () => steps[k] && next(),
  };
}
