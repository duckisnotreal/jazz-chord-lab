// Notes that fall onto the keys: what comes, on which key, and when. Pure numbers; src/ui/fall.js draws them.

/**
 * @typedef {{midi:number, cls?:string, start:number, end:number}} Falling
 * @typedef {{show:Falling[], beats:number[], perBar:number, seconds:number}} Fall times in the round
 */

/**
 * What is in sight at one moment.
 * @param {{fall:Fall, from:number}[]} rounds one after the other; from: when each begins
 * @param {number} t now, on the same clock; below 0 while a bar is counted in
 * @param {number} look s that are in sight
 * @returns {{notes:{midi:number, cls?:string, low:number, high:number, now:boolean}[], beats:{at:number, first:boolean}[]}} low, high,
 *   at: 0 = on the keys, 1 = at the upper edge
 */
export function inSight(rounds, t, look) {
  const notes = [];
  const beats = [];
  for (const { fall, from } of rounds) {
    for (const x of fall.show) {
      const [low, high] = [x.start, x.end].map((s) => (from + s - t) / look);
      if (high > 0 && low < 1) notes.push({ midi: x.midi, cls: x.cls, low: Math.max(0, low), high: Math.min(1, high), now: low <= 0 });
    }
    fall.beats.forEach((b, i) => {
      const at = (from + b - t) / look;
      if (at >= 0 && at <= 1) beats.push({ at, first: i % fall.perBar === 0 });
    });
  }
  return { notes, beats };
}

const BLACK = [1, 3, 6, 8, 10];
const whites = (low, high) => Array.from({ length: high - low + 1 }, (_, i) => low + i).filter((m) => !BLACK.includes(m % 12)).length;
const LEAST = 14; // white keys: two octaves, so that a hand is seen among its neighbours
const GOOD = 24; // px: from here on a key is wide enough

/**
 * The keys to show for these notes. Whole octaves where there is room; on a phone only from the C or F below to the E or B above,
 * because fewer keys are larger keys. It begins and ends between two white keys, so no black key is cut.
 * @param {number[]} midis @param {number} room px @returns {{low:number, high:number}}
 */
export function keysFor(midis, room) {
  const [least, most] = midis.length ? [Math.min(...midis), Math.max(...midis)] : [60, 60];
  let low = Math.max(21, Math.min(84, 12 * Math.floor(least / 12)));
  let high = Math.min(108, Math.max(low + 24, 12 * Math.floor(most / 12) + 12));
  if (room / whites(low, high) >= GOOD) return { low, high };
  const down = (m) => {
    while (m > 21 && ![0, 5].includes(m % 12)) m--;
    return Math.max(21, m);
  };
  const up = (m) => {
    while (m < 108 && ![4, 11].includes(m % 12)) m++;
    return Math.min(108, m);
  };
  [low, high] = [down(least), up(most)];
  while (whites(low, high) < LEAST) {
    if (high < 108 && (high - most <= least - low || low === 21)) high = up(high + 1);
    else low = down(low - 1);
  }
  return { low, high };
}

/** Keys that are needed soon, so that they can be brought into view. @param {{fall:Fall, from:number}[]} rounds @param {number} t @param {number} soon s */
export const comingKeys = (rounds, t, soon) => [...new Set(rounds.flatMap(({ fall, from }) => fall.show.filter((x) => from + x.end > t && from + x.start < t + soon).map((x) => x.midi)))].sort((a, b) => a - b);

/** The number that is counted in, 1 to perBar; null when it is over. @param {number} t below 0 @param {number} beat s @param {number} perBar */
export function countOf(t, beat, perBar) {
  if (t >= 0) return null;
  return Math.max(1, Math.min(perBar, perBar - Math.ceil(-t / beat) + 1));
}
