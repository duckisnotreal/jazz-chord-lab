// The voicings that a player can choose from for one chord: the shapes of jazz and of pop ballads for two hands, each
// with one plain sentence. Turned so that the hand comes from the chord before with the least movement.
import { CHORD_TYPES, parseSymbol } from './chords.js';
import { distance, voiceChords } from './jazzier.js';
import { pc, spellRoot } from './theory.js';
import { suggestVoicings } from './voicings.js';

/** @typedef {import('./theory.js').Key} Key */
/** @typedef {{lh:number[], rh:number[]}} Hands midi, from the lowest note up */
/** @typedef {Hands & {name:string, why:string}} Shape */

export const LOWEST = 33; // midi: A1, the lowest note of a left hand
export const HIGHEST = 84;
const INTERVALS = new Map(CHORD_TYPES.map((t) => [t.quality, t.intervals]));
const HAND_LOW = 55; // the right hand, where a chord is clear
const HAND_HIGH = 79;
const MIDDLE = 66;

const above = (p, floor) => floor + pc(p - floor);
/** Notes on top of each other, each the next one of its kind above the last. @param {number[]} tones pitch classes @param {number} floor */
const stack = (tones, floor) => {
  const out = [];
  for (const p of tones) out.push(above(p, out.length ? out.at(-1) + 1 : floor));
  return out;
};
const middle = (notes) => notes.reduce((sum, m) => sum + m, 0) / notes.length;

/** Every way to turn a grip over, inside the reach of the right hand. @param {number[]} rh */
function turned(rh) {
  const out = [];
  for (let k = 0, now = rh; k < rh.length; k++, now = [...now.slice(1), now[0] + 12].sort((a, b) => a - b)) {
    for (const shift of [-24, -12, 0, 12]) {
      const grip = now.map((m) => m + shift);
      if (grip[0] >= HAND_LOW && grip.at(-1) <= HAND_HIGH) out.push(grip);
    }
  }
  return out.length ? out : [rh];
}
/** The one that is nearest to the hand of before; without one, in the middle of the piano. Half steps rub, most of all at the top. @param {number[][]} grips @param {number[]|null} from */
const nearest = (grips, from) => {
  const rubs = (grip) => grip.filter((m, i) => m - grip[i - 1] === 1).length + (grip.at(-1) - grip.at(-2) === 1 ? 1 : 0);
  const cost = (grip) => 1.5 * rubs(grip) + (from ? distance(grip, from) + 0.05 * Math.abs(middle(grip) - MIDDLE) : Math.abs(middle(grip) - MIDDLE));
  return grips.reduce((best, grip) => (cost(grip) < cost(best) ? grip : best));
};

/** The plain triad that makes the colours of a chord in one grip: how far its root is above that of the chord. */
function onTop(quality) {
  if (/^(maj7|maj9|maj13)$/.test(quality)) return 7; // 5 7 9
  if (/^m(7|9|11|13)$/.test(quality)) return 10; // b7 9 11
  if (/sus4$/.test(quality) && quality !== 'sus4') return 10; // b7 9 11
  if (/^(7|9|13|7#11|9#11|13#11)$/.test(quality)) return 2; // 9 #11 13
  if (/^(7b9|13b9)$/.test(quality)) return 9; // 13 b9 3
  if (/^(7alt|7#9|7b13|7#5)$/.test(quality)) return 8; // b13 1 #9
  return null;
}

const WHY = {
  Plain: 'All its notes side by side.',
  Shell: 'Only the notes that name the chord. It leaves room for a tune.',
  'Rootless A': 'No root in the right hand, as jazz pianists play it.',
  'Rootless B': 'The same notes, turned the other way round.',
  'Drop 2': 'The second note from the top goes down an octave: open and warm.',
  Fourths: 'Built in fourths: modern and airy.',
  'With the 9th': 'One more note, and it sounds softer.',
  Ballad: 'A wide left hand. Roll it if you cannot reach.',
  Big: 'Octaves in the left hand: for a chorus.',
};

/**
 * @param {string} symbol
 * @param {{from?:number[]|null, key?:Key}} [opts] from: the right hand of the chord before
 * @returns {Shape[]} the simple ones first
 */
export function voicingBook(symbol, { from = null, key } = {}) {
  const parsed = parseSymbol(symbol);
  if (!parsed) return [];
  const { root, quality, bass } = parsed;
  const intervals = INTERVALS.get(quality);
  const has = (i) => intervals.includes(i);
  const tone = (i) => pc(root + i);
  const triad = intervals.length === 3;
  const third = [4, 3].find(has);
  const fifth = [7, 6, 8].find(has);
  const seventh = [11, 10].find(has);
  const low = above(root, LOWEST);
  /** @type {Shape[]} */
  const shapes = [];
  const add = (name, lh, rh, why = WHY[name]) => {
    const all = [...lh, ...rh];
    const same = shapes.some((s) => [...s.lh, ...s.rh].join() === all.join());
    if (!same && all.every((m, i) => m >= LOWEST && m <= HIGHEST && (!i || m > all[i - 1]))) shapes.push({ name, lh, rh, why });
  };

  const known = new Map(suggestVoicings(symbol).map((v) => [v.name, v]));
  const take = (theirs, name = theirs, turn = false) => {
    const v = known.get(theirs);
    if (v) add(name, v.lh, turn ? nearest(turned(v.rh), from) : v.rh);
  };
  take('Close', 'Plain', true);
  take('Shell');
  take('Rootless A');
  take('Rootless B');
  take('Drop 2');
  take('Quartal', 'Fourths');

  if (bass === null || bass === root) {
    const wide = third !== undefined && fifth !== undefined && [low, low + fifth, low + 12 + third];
    if (triad && (third === 4 || third === 3) && fifth === 7) add('With the 9th', [low, low + 7], nearest([stack([tone(2), tone(third), tone(7)], 57), stack([tone(third), tone(7), tone(2)], 57), stack([tone(7), tone(2), tone(third)], 55)], from));
    if (wide && triad) add('Ballad', wide, nearest([[tone(fifth), tone(0), tone(third)], [tone(0), tone(third), tone(fifth)]].map((x) => stack(x, wide[2] + 2)), from));
    else if (wide && seventh !== undefined) {
      const ninth = has(1) ? 1 : has(3) && has(4) ? 3 : quality === 'm7b5' ? 5 : 2;
      const colour = has(8) && fifth !== 8 ? 8 : has(9) ? 9 : fifth;
      add('Ballad', wide, nearest([stack([seventh, ninth, colour].map(tone), wide[2] + 2), stack([ninth, colour, seventh].map(tone), wide[2] + 2)], from));
    }
    else if (wide) add('Ballad', wide, nearest([stack(intervals.filter((i) => i).slice(-3).map(tone), wide[2] + 2)], from)); // a 6th or an added 9th
    if (triad) add('Big', [low, low + 12], nearest(turned(stack(intervals.map(tone), 60)).map((g) => [...g, g[0] + 12]).filter((g) => g.at(-1) <= HIGHEST), from));
    const top = onTop(quality);
    if (top !== null) {
      const at = above(root, 43);
      const sus = third === undefined || /sus/.test(quality);
      const lh = sus ? [at, at + 7] : [at, at + third, at + seventh];
      const grips = turned(stack([top, top + 4, top + 7].map(tone), 60)).filter((g) => g[0] > lh.at(-1));
      if (grips.length) add('Triad on top', lh, nearest(grips, from), `On top is a plain ${spellRoot(tone(top), key)} triad.`);
    }
  }
  return shapes;
}

/** What the hands play when nobody chose: the shortest way from the chord before, turned over if need be. @param {string} symbol @param {number[]|null} [from] @returns {Hands} */
export function defaultHands(symbol, from = null) {
  const { lh, rh } = voiceChords([symbol], from)[0];
  return { lh, rh: from ? nearest([rh, ...turned(rh)].filter((grip) => grip[0] > lh.at(-1)), from) : rh };
}

/**
 * The hands for a row of chords: the shape that was picked for a chord, and for the others the smoothest way.
 * @param {{symbol:string, picked?:string}[]} row
 * @param {Key} [key]
 * @returns {Hands[]}
 */
export function handsFor(row, key) {
  const hands = [];
  for (const { symbol, picked } of row) {
    const from = hands.at(-1)?.rh ?? null;
    const own = picked && voicingBook(symbol, { from, key }).find((s) => s.name === picked);
    hands.push(own ? { lh: own.lh, rh: own.rh } : defaultHands(symbol, from));
  }
  return hands;
}
