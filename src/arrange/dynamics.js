// How loud each part of a song is, as a printed sheet says it: a mark where the
// music gets louder or softer and stays so, not one for every bar.

/** @typedef {'pp'|'p'|'mp'|'mf'|'f'|'ff'} Mark */
/** The marks, and how far (in steps of touch, 1 to 127) each is from the usual touch of a song. */
const MARKS = [['pp', -24], ['p', -14.5], ['mp', -5], ['mf', 4], ['f', 13], ['ff', 23]];
const USUAL = 64; // the touch of a song that is neither quiet nor loud
const SHARE = 0.4; // of the difference to it: a recording can be loud with soft hands, so only a part counts
const FURTHEST = 7;
const HEARD = 0.5; // the louder half of a bar tells how loud it is: the tune and the bass, not what fills in
const CHANGE = 3.4; // how sure a new mark has to be
const DOUBT = 6; // steps of touch: bars of the same mark differ by this much
const SHORTEST = 2; // bars

/** How hard the keys are struck in a bar, 1 to 127; null: nothing is struck. @param {number[]} amps 0 to 1 */
export function touchOf(amps) {
  if (!amps.length) return null;
  const loud = [...amps].sort((a, b) => b - a).slice(0, Math.ceil(HEARD * amps.length));
  return (127 * loud.reduce((a, b) => a + b, 0)) / loud.length;
}

/**
 * The marks of a song.
 * @param {number[][]} bars how hard the keys were struck that are struck in each bar, 0 to 1
 * @returns {{bar:number, mark:Mark}[]} the first one stands in the first bar with notes
 */
export function dynamics(bars) {
  const touch = bars.map(touchOf);
  const known = touch.filter((v) => v !== null).sort((a, b) => a - b);
  if (!known.length) return [];
  const middle = known[known.length >> 1];
  const pull = Math.max(-FURTHEST, Math.min(FURTHEST, SHARE * (middle - USUAL)));
  // The likeliest marks for all bars together (Viterbi), each kept for SHORTEST bars or more.
  const states = MARKS.flatMap((_, m) => Array.from({ length: SHORTEST }, (_, age) => ({ m, age })));
  const doubt = (v, m) => (v === null ? 0 : Math.min(4, ((v - middle + pull - MARKS[m][1]) / DOUBT) ** 2 / 2));
  let score = states.map(({ m, age }) => (age ? Infinity : doubt(touch[0], m)));
  const back = [];
  for (let bar = 1; bar < touch.length; bar++) {
    const from = [];
    const next = states.map(({ m, age }, i) => {
      let best = Infinity;
      states.forEach((s, j) => {
        const old = s.age === SHORTEST - 1;
        const stays = s.m === m && (age === s.age + 1 || (old && age === s.age));
        const cost = score[j] + (stays ? 0 : s.m !== m && age === 0 && old ? CHANGE : Infinity);
        if (cost < best) [best, from[i]] = [cost, j];
      });
      return best + doubt(touch[bar], m);
    });
    score = next;
    back.push(from);
  }
  let at = score.indexOf(Math.min(...score));
  const marks = [states[at].m];
  for (const from of back.reverse()) marks.unshift(states[(at = from[at])].m);
  // A bar without a strike has no place for a mark: it stands where the music goes on.
  let last = -1;
  return marks.flatMap((m, bar) => (touch[bar] === null || m === last ? [] : [{ bar, mark: MARKS[(last = m)][0] }]));
}
