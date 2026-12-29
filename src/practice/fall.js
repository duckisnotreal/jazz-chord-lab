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

/** Keys that are needed soon, so that they can be brought into view. @param {{fall:Fall, from:number}[]} rounds @param {number} t @param {number} soon s */
export const comingKeys = (rounds, t, soon) => [...new Set(rounds.flatMap(({ fall, from }) => fall.show.filter((x) => from + x.end > t && from + x.start < t + soon).map((x) => x.midi)))].sort((a, b) => a - b);

/** The number that is counted in, 1 to perBar; null when it is over. @param {number} t below 0 @param {number} beat s @param {number} perBar */
export function countOf(t, beat, perBar) {
  if (t >= 0) return null;
  return Math.max(1, Math.min(perBar, perBar - Math.ceil(-t / beat) + 1));
}
