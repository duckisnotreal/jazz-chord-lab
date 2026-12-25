// How far apart the notes of a bar stand. A typesetter gives a note more room the longer it sounds, though not twice
// the room for twice the time, and never so little that two signs of a staff touch. What decides at each moment is the
// shortest note that sounds, so that triplets stay even above two eighths (J. S. Gourlay, "Spacing a line of music").

const QUARTER = 3.6; // staff spaces for a quarter note, where nothing is squeezed or stretched
const LONGER = 0.5; // to the power of: a note twice as long gets 1.41 times the room
const BETWEEN = 0.5; // staff spaces at least between two signs of a staff
const STEP = 1.2; // and between two moments, so that one sees which note comes first
const START = 1.2; // from the barline to the first note
const SIGN = 0.6; // or to the accidental in front of it
const END = 1; // from the last sign to the barline
const EMPTY = 8; // for a bar where nothing is written but a rest in its middle
const CLOSE = 0.01; // good enough, in staff spaces

/**
 * @typedef {object} Sign a note, a chord or a rest
 * @property {number} at when, in quarters from the start of the bar
 * @property {number} lasts in quarters
 * @property {number} staff
 * @property {number} left staff spaces that its accidentals and grace notes need in front of it
 * @property {number} right staff spaces for itself and its dots
 */

/** @typedef {{at:number, room:number, reach:{staff:number, left:number, right:number}[]}} Moment */

const EVEN = 1e-3; // of a quarter: the same moment

/**
 * The moments of a bar where something begins, with the room that each one asks for until the next.
 * @param {Sign[]} signs
 * @param {number} length of the bar in quarters
 * @returns {Moment[]}
 */
export function moments(signs, length) {
  const out = [];
  for (const x of [...signs].sort((a, b) => a.at - b.at)) {
    if (!out.length || x.at - out.at(-1).at > EVEN) out.push({ at: x.at, room: 0, reach: [] });
    const { reach } = out.at(-1);
    const same = reach.find((r) => r.staff === x.staff);
    if (same) Object.assign(same, { left: Math.max(same.left, x.left), right: Math.max(same.right, x.right) });
    else reach.push({ staff: x.staff, left: x.left, right: x.right });
  }
  out.forEach((m, i) => {
    const until = Math.max(EVEN, (out[i + 1]?.at ?? length) - m.at);
    const sounding = signs.filter((x) => x.at <= m.at + EVEN && x.at + x.lasts > m.at + EVEN).map((x) => x.lasts);
    const shortest = Math.min(...sounding, Infinity);
    const note = Number.isFinite(shortest) ? Math.max(shortest, until) : until;
    m.room = QUARTER * note ** LONGER * (until / note);
  });
  return out;
}

/**
 * Where each moment stands, and how wide the bar is then.
 * @param {Moment[]} bar
 * @param {number} pull 1 as it looks best, less is tighter; at 0 the signs stand as close as they can
 * @returns {{places:number[], width:number}} in staff spaces from the barline
 */
export function spread(bar, pull) {
  if (!bar.length) return { places: [], width: EMPTY * Math.max(0.5, pull) };
  const edge = new Map(); // staff -> where its last sign ends
  const places = [];
  bar.forEach(({ reach }, i) => {
    let x = i ? places[i - 1] + Math.max(STEP, bar[i - 1].room * pull) : START;
    for (const r of reach) x = Math.max(x, (edge.has(r.staff) ? edge.get(r.staff) + BETWEEN : SIGN) + r.left);
    places.push(x);
    for (const r of reach) edge.set(r.staff, x + r.right);
  });
  return { places, width: Math.max(places.at(-1) + bar.at(-1).room * pull, ...[...edge.values()].map((x) => x + END)) };
}

/**
 * The pull at which these bars together are as wide as that; 0 if they do not fit.
 * @param {((pull:number)=>number)[]} widths of each bar
 * @param {number} room
 */
export function pullFor(widths, room) {
  const all = (pull) => widths.reduce((sum, wide) => sum + wide(pull), 0);
  if (all(0) >= room) return 0;
  let [low, high] = [0, 1];
  while (all(high) < room) [low, high] = [high, high * 2];
  while (all(high) - all(low) > CLOSE) {
    const middle = (low + high) / 2;
    if (all(middle) < room) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * The moments of a bar in this much room. Where even the closest does not fit, all come closer by the same.
 * @param {Moment[]} bar
 * @param {number} room
 * @returns {number[]}
 */
export function settle(bar, room) {
  const { places, width } = spread(bar, pullFor([(pull) => spread(bar, pull).width], room));
  return width > room ? places.map((x) => (x * room) / width) : places;
}
